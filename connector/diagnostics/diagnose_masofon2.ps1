<#
  OrderBot - Masofon2 / Hashavshevet READ-ONLY diagnostic
  -------------------------------------------------------
  What it does:   looks for Masofon2.exe, Masofon.ini, BAT files, WPR mapping files,
                  ERR folders, Excel ODBC drivers, scheduled tasks and folder permissions,
                  and writes a report to a NEW folder on your Desktop.
  What it never does: it does not delete, change, move, rename or run any existing file,
                  does not start Masofon2 or Hashavshevet, does not open the Hashavshevet
                  database, does not change the registry or any setting.
                  The only thing it creates is the report folder (and a .zip of it).

  How to run (Windows PowerShell 5.1 or PowerShell 7):
     powershell -NoProfile -ExecutionPolicy Bypass -File .\diagnose_masofon2.ps1
  Optional:
     -ExtraRoots "D:\Hash","\\SERVER\Hash"   additional folders to scan
     -NoFileContents                          do not copy text of INI/BAT/ERR files into the report
#>
[CmdletBinding()]
param(
    [string[]]$ExtraRoots = @(),
    [switch]$NoFileContents,
    [int]$MaxDepth = 5,
    [int]$MaxErrFiles = 10,
    [int]$MaxLinesPerFile = 60
)

$ErrorActionPreference = 'SilentlyContinue'
Set-StrictMode -Off

# ---------------------------------------------------------------- helpers
$stamp     = Get-Date -Format 'yyyyMMdd_HHmmss'
$desktop   = [Environment]::GetFolderPath('Desktop')
$outDir    = Join-Path $desktop ("OrderBot_Diag_" + $stamp)
New-Item -ItemType Directory -Path $outDir -Force | Out-Null
$reportTxt = Join-Path $outDir 'report.txt'
$reportJs  = Join-Path $outDir 'report.json'
$utf8      = New-Object System.Text.UTF8Encoding($true)
$lines     = New-Object System.Collections.Generic.List[string]
$data      = [ordered]@{}

function Say([string]$s) { $lines.Add($s); Write-Host $s }
function Section([string]$title) { Say ''; Say ('=' * 70); Say $title; Say ('=' * 70) }

# Hebrew words built from char codes so the script stays ASCII-safe on any code page
$HEB_HASH  = -join ([char[]](0x05D7,0x05E9,0x05D1,0x05E9,0x05D1,0x05EA))          # chashbashevet
$HEB_PASS  = -join ([char[]](0x05E1,0x05D9,0x05E1,0x05DE))                         # sisma (prefix)
$secretRx  = "(?i)(pass|pwd|password|secret|token|key=|$HEB_PASS)"

function Mask-Line([string]$l) {
    if ($l -match $secretRx) {
        $idx = $l.IndexOfAny([char[]]'=:')
        if ($idx -ge 0) { return $l.Substring(0, $idx + 1) + ' ***MASKED***' }
        return '***MASKED LINE***'
    }
    return $l
}

function Read-TextSafe([string]$path, [int]$max) {
    # read-only; tries Windows-1255 (Hebrew Windows), DOS Hebrew (862) and UTF-8
    $bytes = [System.IO.File]::ReadAllBytes($path)
    $encs = @()
    try { $encs += [System.Text.Encoding]::GetEncoding(1255) } catch {}
    try { $encs += [System.Text.Encoding]::GetEncoding(862) } catch {}
    $encs += [System.Text.Encoding]::UTF8
    $best = $null; $bestScore = -1; $bestName = ''
    foreach ($e in $encs) {
        $t = $e.GetString($bytes)
        $heb = ([regex]::Matches($t, '[\u05D0-\u05EA]')).Count
        $bad = ([regex]::Matches($t, '\uFFFD')).Count
        $score = $heb - (10 * $bad)
        if ($score -gt $bestScore) { $best = $t; $bestScore = $score; $bestName = $e.WebName }
    }
    $all = $best -split "`r?`n"
    return [pscustomobject]@{ Encoding = $bestName; TotalLines = $all.Count; Lines = ($all | Select-Object -First $max | ForEach-Object { Mask-Line $_ }) }
}

function File-Info($f) {
    [ordered]@{
        Path = $f.FullName; Size = $f.Length
        Modified = $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
    }
}

function Acl-Summary([string]$path) {
    $acl = Get-Acl -Path $path
    if (-not $acl) { return @('(could not read permissions)') }
    $acl.Access | ForEach-Object { "{0} : {1} ({2})" -f $_.IdentityReference, $_.FileSystemRights, $_.AccessControlType }
}

function Find-Files([string[]]$roots, [string[]]$patterns, [int]$depth) {
    $found = @()
    foreach ($r in ($roots | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)) {
        foreach ($p in $patterns) {
            $found += Get-ChildItem -LiteralPath $r -Filter $p -File -Recurse -Depth $depth -Force -ErrorAction SilentlyContinue
        }
    }
    $found | Sort-Object FullName -Unique
}

# ---------------------------------------------------------------- 0. environment
Section '0. Environment'
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
Say ("Report folder : " + $outDir)
Say ("Windows       : " + $os.Caption + ' ' + $os.Version + ' (' + $os.OSArchitecture + ')')
Say ("RAM (GB)      : " + [math]::Round($cs.TotalPhysicalMemory / 1GB, 1))
Say ("User          : " + [Environment]::UserDomainName + '\' + [Environment]::UserName)
Say ("PowerShell    : " + $PSVersionTable.PSVersion.ToString() + '  64-bit process: ' + [Environment]::Is64BitProcess)
$data.environment = [ordered]@{ windows = $os.Caption; version = $os.Version; arch = $os.OSArchitecture; ramGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1); ps = $PSVersionTable.PSVersion.ToString() }
$drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match '^[A-Z]:\\$' }
Say ("Drives        : " + (($drives | ForEach-Object { $_.Root + ' (' + [math]::Round($_.Free / 1GB, 0) + 'GB free)' }) -join ', '))
$mapped = Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 4 } | ForEach-Object { $_.DeviceID + ' -> ' + $_.ProviderName }
if ($mapped) { Say ("Network drives: " + ($mapped -join ', ')) }

# ---------------------------------------------------------------- 1. installed software (registry, read only)
Section '1. Installed Hashavshevet / Wizsoft software (registry, read-only)'
$uninstallKeys = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')
$prodRx = "(?i)(wiz|hash|h-erp|masofon|$HEB_HASH)"
$installed = foreach ($k in $uninstallKeys) {
  Get-ItemProperty $k | Where-Object { ($_.DisplayName -match $prodRx) -or ($_.Publisher -match $prodRx) } |
    Select-Object DisplayName, DisplayVersion, Publisher, InstallLocation, InstallDate
}
if ($installed) { $installed | ForEach-Object { Say ("  " + $_.DisplayName + " | ver " + $_.DisplayVersion + " | " + $_.Publisher + " | " + $_.InstallLocation) } }
else { Say '  (no matching entries in Uninstall registry)' }
$data.installed = @($installed)

$regRoots = @('HKLM:\SOFTWARE\Wizsoft','HKLM:\SOFTWARE\WOW6432Node\Wizsoft','HKCU:\SOFTWARE\Wizsoft',
              'HKCU:\SOFTWARE\VB and VBA Program Settings')
$regDump = @()
foreach ($rr in $regRoots) {
  if (Test-Path $rr) {
    Say ("  Registry key found: " + $rr)
    Get-ChildItem $rr -Recurse | Select-Object -First 80 | ForEach-Object {
      $p = Get-ItemProperty $_.PSPath
      foreach ($prop in $p.PSObject.Properties) {
        if ($prop.Name -notmatch '^PS') {
          $line = ("    " + $_.Name + " :: " + $prop.Name + " = " + $prop.Value)
          $line = Mask-Line $line
          Say $line; $regDump += $line
        }
      }
    }
  }
}
$data.registry = $regDump

# ---------------------------------------------------------------- 2. candidate roots
Section '2. Folders that will be scanned'
$roots = New-Object System.Collections.Generic.List[string]
foreach ($pf in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramData, $env:PUBLIC)) { if ($pf) { $roots.Add($pf) } }
foreach ($d in $drives) {
  Get-ChildItem -LiteralPath $d.Root -Directory -Force | Where-Object { $_.Name -match $prodRx -or $_.Name -match '(?i)^(rep|data|erp)$' } | ForEach-Object { $roots.Add($_.FullName) }
}
foreach ($i in $installed) { if ($i.InstallLocation) { $roots.Add($i.InstallLocation) } }
$roots.Add([Environment]::GetFolderPath('Desktop'))
$roots.Add((Join-Path $env:PUBLIC 'Desktop'))
foreach ($x in $ExtraRoots) { $roots.Add($x) }
$roots = @($roots | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)
$roots | ForEach-Object { Say ("  " + $_) }

# ---------------------------------------------------------------- 3. Masofon2.exe
Section '3. Masofon2.exe and nearby programs'
$exe = Find-Files $roots @('Masofon2.exe','Masofon*.exe') $MaxDepth
if (-not $exe) {
  Say '  Not found in the folders above. Deep scan of fixed drives (depth 4) ...'
  $exe = Find-Files ($drives | ForEach-Object { $_.Root }) @('Masofon2.exe') 4
}
$exeInfo = @()
foreach ($e in $exe) {
  $v = $e.VersionInfo
  Say ("  FOUND: " + $e.FullName)
  Say ("     FileVersion=" + $v.FileVersion + "  ProductVersion=" + $v.ProductVersion + "  Company=" + $v.CompanyName + "  Modified=" + $e.LastWriteTime)
  $exeInfo += [ordered]@{ path = $e.FullName; fileVersion = $v.FileVersion; productVersion = $v.ProductVersion; company = $v.CompanyName; product = $v.ProductName; modified = $e.LastWriteTime.ToString('s') }
  # other executables in the same folder (names + versions only)
  Get-ChildItem -LiteralPath $e.DirectoryName -Filter *.exe -File | Select-Object -First 40 | ForEach-Object {
    Say ("     neighbour: " + $_.Name + "  ver " + $_.VersionInfo.FileVersion)
  }
}
if (-not $exe) { Say '  Masofon2.exe was NOT found. Please run again with -ExtraRoots "<folder where Hashavshevet is installed>".' }
$data.masofonExe = $exeInfo
$progDirs = @($exe | ForEach-Object { $_.DirectoryName } | Select-Object -Unique)

# ---------------------------------------------------------------- 4. INI files (Masofon.ini etc.)
Section '4. Settings files (Masofon INI and other INI in the program folder)'
$iniFiles = Find-Files (@($roots) + @($progDirs)) @('*Masofon*.ini','Masofon.ini','ini.Masofon','*.ini') 3 |
            Where-Object { $_.Name -match '(?i)masofon' -or ($progDirs -contains $_.DirectoryName) } | Select-Object -First 40
$iniOut = @()
$repDirs = New-Object System.Collections.Generic.List[string]
foreach ($f in $iniFiles) {
  Say ("  " + $f.FullName + "  (" + $f.Length + " bytes, " + $f.LastWriteTime + ")")
  $t = Read-TextSafe $f.FullName $MaxLinesPerFile
  foreach ($l in $t.Lines) { if ($l -match '(?i)(rep|directory|path|dir)\s*=\s*(.+)$') { $repDirs.Add($Matches[2].Trim().Trim('"')) } }
  if (-not $NoFileContents -and ($f.Name -match '(?i)masofon')) {
    Say ("    --- content (" + $t.Encoding + ", first " + $MaxLinesPerFile + " of " + $t.TotalLines + " lines, secrets masked) ---")
    $t.Lines | ForEach-Object { Say ("    | " + $_) }
  }
  $iniOut += [ordered]@{ file = (File-Info $f); encoding = $t.Encoding; lines = $(if ($NoFileContents -or ($f.Name -notmatch '(?i)masofon')) { @() } else { @($t.Lines) }) }
}
if (-not $iniFiles) { Say '  (no Masofon INI found)' }
$data.iniFiles = $iniOut
$repDirs = @($repDirs | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -Unique)
if ($repDirs) { Say ("  Paths mentioned in INI files that exist: " + ($repDirs -join ' ; ')) }

# ---------------------------------------------------------------- 5. BAT / CMD launch files
Section '5. BAT/CMD files that mention Masofon or Hashavshevet'
$batRoots = @($roots) + @($progDirs) + @($repDirs)
$bats = Find-Files $batRoots @('*.bat','*.cmd') $MaxDepth
$batOut = @()
foreach ($b in $bats) {
  $t = Read-TextSafe $b.FullName 200
  $joined = ($t.Lines -join "`n")
  if ($joined -match '(?i)masofon' -or $joined -match $prodRx) {
    Say ("  " + $b.FullName + "  (" + $b.LastWriteTime + ")")
    if (-not $NoFileContents) { $t.Lines | Select-Object -First $MaxLinesPerFile | ForEach-Object { Say ("    | " + $_) } }
    $batOut += [ordered]@{ file = (File-Info $b); lines = $(if ($NoFileContents) { @() } else { @($t.Lines | Select-Object -First $MaxLinesPerFile) }) }
  }
}
# shortcuts on desktops that point to a BAT or to Masofon
$shell = New-Object -ComObject WScript.Shell
$lnks = Find-Files @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:PUBLIC 'Desktop')) @('*.lnk') 1
foreach ($l in $lnks) {
  $sc = $shell.CreateShortcut($l.FullName)   # reads the shortcut only, does not save it
  if ($sc.TargetPath -match '(?i)(\.bat|\.cmd|masofon)' -or $sc.Arguments -match '(?i)masofon') {
    Say ("  Shortcut " + $l.Name + " -> " + $sc.TargetPath + " " + $sc.Arguments + "  (start in: " + $sc.WorkingDirectory + ")")
    $batOut += [ordered]@{ shortcut = $l.FullName; target = $sc.TargetPath; args = $sc.Arguments; workDir = $sc.WorkingDirectory }
  }
}
if (-not $batOut) { Say '  (none found)' }
$data.batFiles = $batOut

# ---------------------------------------------------------------- 6. WPR mapping files
Section '6. WPR field-mapping files (ODBC import definitions)'
$wprs = Find-Files (@($roots) + @($progDirs) + @($repDirs)) @('*.wpr') $MaxDepth
$wprOut = @()
foreach ($w in $wprs) {
  Say ("  " + $w.FullName + "  (" + $w.Length + " bytes, " + $w.LastWriteTime + ")")
  # copy the mapping file into the report folder (copy only - original untouched)
  $dest = Join-Path $outDir ('wpr_' + ($w.FullName -replace '[:\\ ]','_'))
  Copy-Item -LiteralPath $w.FullName -Destination $dest
  $t = Read-TextSafe $w.FullName $MaxLinesPerFile
  $hits = $t.Lines | Where-Object { $_ -match '(?i)(AAA|xls|odbc|dsn|dbq|table|range)' } | Select-Object -First 15
  $hits | ForEach-Object { Say ("    > " + $_) }
  $wprOut += [ordered]@{ file = (File-Info $w); interestingLines = @($hits); copiedTo = $dest }
}
if (-not $wprs) { Say '  (no .wpr files found)' }
$data.wprFiles = $wprOut

# ---------------------------------------------------------------- 7. ERR folders and logs
Section '7. ERR folders (Masofon2 error/import logs)'
$errDirs = @()
foreach ($r in (@($roots) + @($progDirs) + @($repDirs) | Select-Object -Unique)) {
  $errDirs += Get-ChildItem -LiteralPath $r -Directory -Recurse -Depth $MaxDepth -Force | Where-Object { $_.Name -ieq 'ERR' }
}
$errOut = @()
foreach ($d in ($errDirs | Sort-Object FullName -Unique)) {
  $files = Get-ChildItem -LiteralPath $d.FullName -File | Sort-Object LastWriteTime -Descending
  Say ("  " + $d.FullName + "  (" + $files.Count + " files)")
  $entry = [ordered]@{ dir = $d.FullName; fileCount = $files.Count; newest = @() }
  foreach ($f in ($files | Select-Object -First $MaxErrFiles)) {
    Say ("    " + $f.Name + "  " + $f.Length + " bytes  " + $f.LastWriteTime)
    $item = [ordered]@{ file = (File-Info $f) }
    if (-not $NoFileContents -and $f.Length -lt 2MB) {
      $t = Read-TextSafe $f.FullName 30
      $item.encoding = $t.Encoding; $item.lines = @($t.Lines)
      $t.Lines | Select-Object -First 30 | ForEach-Object { Say ("      | " + $_) }
    }
    $entry.newest += $item
  }
  $errOut += $entry
}
if (-not $errDirs) { Say '  (no ERR folder found)' }
$data.errDirs = $errOut

# ---------------------------------------------------------------- 8. import/export folders and Excel files with AAA
Section '8. Import folders and Excel files (names only; looks for the AAA range)'
$xls = Find-Files (@($roots) + @($repDirs)) @('*.xlsx','*.xls') 3 | Sort-Object LastWriteTime -Descending | Select-Object -First 60
$xlsOut = @()
foreach ($x in $xls) {
  $hasAAA = $null
  if ($x.Extension -ieq '.xlsx') {
    try {
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $zip = [System.IO.Compression.ZipFile]::OpenRead($x.FullName)    # read-only open
      $wb = $zip.Entries | Where-Object { $_.FullName -eq 'xl/workbook.xml' }
      if ($wb) { $sr = New-Object System.IO.StreamReader($wb.Open()); $xml = $sr.ReadToEnd(); $sr.Close()
                 $hasAAA = [bool]($xml -match 'definedName[^>]*name="AAA"') }
      $zip.Dispose()
    } catch { $hasAAA = $null }
  }
  if ($hasAAA -or $x.Name -match '^\d+_\d+\.xlsx?$') {
    Say ("  " + $x.FullName + "  " + $x.LastWriteTime + "  AAA range: " + $hasAAA)
    $xlsOut += [ordered]@{ file = (File-Info $x); hasAAA = $hasAAA }
  }
}
if (-not $xlsOut) { Say '  (no Excel file with an AAA range found in scanned folders)' }
$data.excelFiles = $xlsOut

# ---------------------------------------------------------------- 9. ODBC drivers (Excel) - 32/64 bit matters for WPR/ODBC import
Section '9. ODBC drivers and DSNs (read-only list)'
$drv = @()
foreach ($k in @('HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers','HKLM:\SOFTWARE\WOW6432Node\ODBC\ODBCINST.INI\ODBC Drivers')) {
  $bits = $(if ($k -match 'WOW6432') { '32-bit' } else { '64-bit' })
  $p = Get-ItemProperty $k
  if ($p) { foreach ($prop in $p.PSObject.Properties) { if ($prop.Name -notmatch '^PS' -and $prop.Name -match '(?i)(excel|access|text|sql)') { Say ("  [" + $bits + "] " + $prop.Name); $drv += ($bits + ' ' + $prop.Name) } } }
}
$dsn = Get-OdbcDsn | Select-Object Name, DsnType, Platform, DriverName
$dsn | ForEach-Object { Say ("  DSN " + $_.Name + " | " + $_.DsnType + " | " + $_.Platform + " | " + $_.DriverName) }
$data.odbcDrivers = $drv; $data.odbcDsn = @($dsn)

# ---------------------------------------------------------------- 10. scheduled tasks
Section '10. Scheduled tasks that run Masofon or a BAT'
$tasks = Get-ScheduledTask | ForEach-Object {
  $t = $_
  foreach ($a in $t.Actions) {
    if ("$($a.Execute) $($a.Arguments)" -match '(?i)(masofon|\.bat|\.cmd)') {
      [ordered]@{ name = $t.TaskName; path = $t.TaskPath; state = "$($t.State)"; exec = $a.Execute; args = $a.Arguments; workDir = $a.WorkingDirectory }
    }
  }
}
$tasks | ForEach-Object { Say ("  " + $_.path + $_.name + " [" + $_.state + "] -> " + $_.exec + " " + $_.args) }
if (-not $tasks) { Say '  (none)' }
$data.scheduledTasks = @($tasks)

# ---------------------------------------------------------------- 11. permissions on key folders
Section '11. Permissions on key folders (read-only check, nothing is written there)'
$permOut = @()
foreach ($d in (@($progDirs) + @($repDirs) + @($errOut | ForEach-Object { $_.dir }) | Select-Object -Unique)) {
  Say ("  " + $d)
  $a = Acl-Summary $d
  $a | Select-Object -First 12 | ForEach-Object { Say ("    " + $_) }
  $permOut += [ordered]@{ dir = $d; acl = @($a) }
}
$data.permissions = $permOut

# ---------------------------------------------------------------- 12. running processes
Section '12. Hashavshevet-related processes running now'
$procs = Get-Process | Where-Object { $_.ProcessName -match $prodRx -or $_.Path -match $prodRx } | Select-Object ProcessName, Id, Path
$procs | ForEach-Object { Say ("  " + $_.ProcessName + " (pid " + $_.Id + ") " + $_.Path) }
if (-not $procs) { Say '  (none running)' }
$data.processes = @($procs)

# ---------------------------------------------------------------- save
Section 'Done'
Say ("Report saved in: " + $outDir)
[System.IO.File]::WriteAllLines($reportTxt, $lines, $utf8)
$json = $data | ConvertTo-Json -Depth 8
[System.IO.File]::WriteAllText($reportJs, $json, $utf8)
$zipPath = $outDir + '.zip'
Compress-Archive -Path (Join-Path $outDir '*') -DestinationPath $zipPath -Force
Write-Host ''
Write-Host ("Send this file back: " + $zipPath) -ForegroundColor Green
