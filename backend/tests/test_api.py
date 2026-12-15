from __future__ import annotations

from fastapi.testclient import TestClient

from pulse.app import app


def test_health_demo_read_write_disconnect() -> None:
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["ok"] is True

        demo = client.post("/api/demo")
        assert demo.status_code == 200
        assert demo.json()["mode"] == "demo"
        assert demo.json()["connected"] is True

        variables = client.get("/api/variables?limit=100").json()
        assert variables["total"] >= 10
        target = next(
            item for item in variables["items"] if item["id"] == "demo:control.target_rpm"
        )
        assert target["writable"] is True

        read = client.post("/api/read", json={"ids": [target["id"]]})
        assert read.status_code == 200
        value = read.json()["values"][target["id"]]
        assert isinstance(value, (int, float))

        written = client.post(
            "/api/write",
            json={"id": target["id"], "value": 1800, "halt": True},
        )
        assert written.status_code == 200
        assert written.json()["value"] == 1800.0

        read_back = client.post("/api/read", json={"ids": [target["id"]]}).json()
        assert read_back["values"][target["id"]] == 1800.0

        disconnected = client.post("/api/disconnect")
        assert disconnected.status_code == 200
        assert disconnected.json()["mode"] == "idle"
        assert client.get("/api/variables").json()["total"] == 0
