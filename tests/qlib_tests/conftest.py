import pytest
from cuemol import internal


@pytest.fixture
def ba_obj():
    def _fn():
        return internal.createObj("ByteArray")

    return _fn


@pytest.fixture
def ba_int32_obj(ba_obj):
    def _fn(size=100):
        result = ba_obj()
        result.init(result.INT32, size)
        for i in range(size):
            result.setAt(i, i)
        return result

    return _fn
