import pytest
from fastapi import HTTPException

import main


def _source(host="db.example.org"):
    return main.DataSourceConnection(
        host=host,
        port=5432,
        database="app",
        user="reader",
        password="secret",
    )


def test_connection_options_blocks_all_hosts_when_unset_or_empty(monkeypatch):
    monkeypatch.delenv("SQL_SOURCE_ALLOWED_HOSTS", raising=False)
    with pytest.raises(HTTPException) as exc:
        _source("localhost").connection_options()
    assert exc.value.status_code == 403
    assert "SQL_SOURCE_ALLOWED_HOSTS" in exc.value.detail

    monkeypatch.setenv("SQL_SOURCE_ALLOWED_HOSTS", "  ,  ")
    with pytest.raises(HTTPException) as exc:
        _source("db.example.org").connection_options()
    assert exc.value.status_code == 403
    assert "SQL_SOURCE_ALLOWED_HOSTS" in exc.value.detail


def test_connection_options_allows_only_listed_hosts(monkeypatch):
    monkeypatch.setenv("SQL_SOURCE_ALLOWED_HOSTS", "DB.Example.org, reports.internal")
    opts = _source("db.example.org").connection_options()
    assert opts["host"] == "db.example.org"

    with pytest.raises(HTTPException) as exc:
        _source("blocked.example.org").connection_options()
    assert exc.value.status_code == 403
    assert "SQL_SOURCE_ALLOWED_HOSTS" in exc.value.detail
