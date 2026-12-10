"""Connection layer to Hashavshevet through Masofon2 (automatic import utility).

Nothing in this package talks to the Hashavshevet database. It only:
  1. builds and checks the AAA Excel file,
  2. (when explicitly enabled for a TEST company) runs the BAT file that Masofon2 itself created,
  3. reads the ERR logs Masofon2 writes, and
  4. keeps an order in PENDING_VERIFICATION until a person (or a future read-back check)
     confirms the document really exists in Hashavshevet with the same account, reference and lines.
"""
from .aaa_export import AAA_HEADERS, ExportError, build_aaa_file, validate_order_for_export, verify_aaa_file  # noqa: F401
from .err_parser import ErrReport, parse_err_text  # noqa: F401
from .runner import Masofon2Runner, PreflightError  # noqa: F401
