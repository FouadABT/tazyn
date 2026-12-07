import pytest

from tazyn_orchestrator.paths import host_controller_binary


@pytest.fixture(scope="session")
def controller_bin():
    try:
        return host_controller_binary()
    except FileNotFoundError as exc:
        pytest.skip(f"BLOCKED (environment): {exc}")
