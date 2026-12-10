import os

from app.config import _load_dotenv


def test_dotenv_inline_comments_and_bom(tmp_path, monkeypatch):
    for k in ("OB_A", "OB_B", "OB_C", "OB_D", "OB_E"):
        monkeypatch.delenv(k, raising=False)
    p = tmp_path / ".env"
    p.write_text(
        "# comment\n"
        "OB_A=127.0.0.1      # keep local\n"
        "OB_B=          # python -m app.manage new-secret\n"
        "OB_C=\"a # not a comment\"\n"
        "OB_D=abc#def\n"
        "OB_E=false  # must be true\n",
        encoding="utf-8-sig",
    )
    _load_dotenv(p)
    assert os.environ["OB_A"] == "127.0.0.1"
    assert os.environ["OB_B"] == ""
    assert os.environ["OB_C"] == "a # not a comment"
    assert os.environ["OB_D"] == "abc#def"
    assert os.environ["OB_E"] == "false"
