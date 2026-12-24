# Agent 6 report – Hashavshevet Integration

**Prepared by:** Project Lead after the research subagent failed to start (runtime returned “requested model is not supported”). Official pages were fetched directly; this is not a connection test.

## What gvia currently does

- gvia supports manual workbook import for ledger, debts, payments, balances, and customer/contact data through `web/src/components/ImportPage.tsx`; `web/src/lib/excel.ts` parses exported files.
- The interface describes exporting a Hashavshevet report to Excel and uploading it. No H-Connect or direct SQL client was identified in the gvia code review.
- Project context records SQL/ODBC read access to ORGANZA_PLUS as blocked pending IT approval; H-Connect was previously recorded as not installed. These are workspace notes, not a fresh inspection of the accounting computer.
- The separate order-import functionality is out of this project scope.

## Official integration paths found

1. **H-Connect / Windows H-ERP report export:** The official [H-Connect introduction](https://api.h-erp.co.il/docs/api/) says the API is available from H-ERP SP3 2022 onward, communicates with a dedicated Hashavshevet server rather than directly with the customer SQL server, and requires customer registration, installation of a local plugin, and a monthly subscription. It also describes provider registration, test environment, and separate provider fees/support.
2. **Custom report export:** Official [Export Data introduction](https://api.h-erp.co.il/docs/exportintro/) describes creating a report in Hashavshevet's Report Generator and invoking it through H-Connect. The [Reports Query reference](https://api.h-erp.co.il/docs/reports_query/) documents custom report export. This is the strongest candidate to investigate for a read-only customer/invoice/payment feed, but report contents, safe credentials, company scoping, rate limits, incremental updates, and permissions must be confirmed with Hashavshevet and IT.
3. **H-WEB API:** Official [H-WEB product page](https://www.h-erp.co.il/h-web-cloud/) describes a separate cloud product with a two-way API and links to [WizCloud API documentation](https://docs.wizcloud.co.il/). This is not evidence that the Windows 2026a installation has that API or that it is enabled for this company.
4. **Read-only SQL/ODBC:** Could be considered only after IT provisions a dedicated read-only identity and confirms the schema/views to query. The current project notes say access is blocked; do not use a write-capable login or write to Hashavshevet tables.
5. **Manual reports:** The current Excel import remains the known local path; it is operationally simple but depends on staff export/upload and explicit reconciliation.

## Recommendation and blockers

- First ask Hashavshevet/IT whether the installed Windows edition and license support H-Connect **Reports Query** for a test company and what export-only access controls are available.
- Prototype only in `ORGANZA_DEMO`, using a report with account key, document/transaction identifier, dates, debit/credit amounts, and closing balance. Validate repeated exports and reconciliation before scheduling anything.
- Keep H-Connect credentials and signing material server-side; never embed them in the browser or commit them. Do not enable import/write plugins as part of a read-only experiment.
- Use a read-only SQL identity only if officially supported and separately approved. Document a supported schema/query contract before implementation.
- No customer data, credentials, accounting server, or live company was accessed. The research subagent did not produce an independent report due to a tool/runtime failure; Project Lead covered this scope directly.
