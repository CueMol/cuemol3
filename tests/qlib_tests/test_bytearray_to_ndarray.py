"""ByteArray -> numpy array: toNDArray shares the memory, copyToNDArray copies."""

import gc

import numpy as np
import pytest

from cuemol import internal


@pytest.mark.parametrize("convert", [internal.toNDArray, internal.copyToNDArray])
@pytest.mark.parametrize(
    "elem, dtype, value",
    [
        ("UINT8", "uint8", 123),
        ("INT32", "int32", -123456),
        ("FLOAT32", "float32", 1.25),
        ("FLOAT64", "float64", 1.23),
    ],
)
def test_element_type_and_values(ba_obj, convert, elem, dtype, value):
    target = ba_obj()
    target.init(getattr(target, elem), 100)
    set_at = target.setAtF if elem.startswith("FLOAT") else target.setAt
    for i in range(100):
        set_at(i, value)

    arr = convert(target)
    assert arr.dtype == dtype
    np.testing.assert_array_equal(arr, np.full(100, value, dtype=dtype))


def test_each_array_shares_the_memory_and_holds_one_reference(ba_int32_obj):
    target = ba_int32_obj()
    arrays = [internal.toNDArray(target) for _ in range(3)]
    assert internal.getRefCount(target) == 1 + 3

    arrays[0][11] = 71
    assert [arr[11] for arr in arrays] == [71, 71, 71]

    del arrays[1]
    gc.collect()
    assert internal.getRefCount(target) == 1 + 2
    del arrays
    gc.collect()
    assert internal.getRefCount(target) == 1


def test_array_outlives_the_bytearray_wrapper(ba_int32_obj):
    size = 100_000
    target = ba_int32_obj(size=size)
    arr = internal.toNDArray(target)
    del target
    gc.collect()

    arr[:] = 123
    np.testing.assert_array_equal(arr, np.full(size, 123))


def test_a_view_keeps_the_memory_alive(ba_int32_obj):
    target = ba_int32_obj()
    arr = internal.toNDArray(target)
    view = arr.reshape(10, 10)[1]
    del arr
    gc.collect()

    assert internal.getRefCount(target) == 2
    np.testing.assert_array_equal(view, np.arange(10, 20))

    del view
    gc.collect()
    assert internal.getRefCount(target) == 1
