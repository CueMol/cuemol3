"""numpy array -> ByteArray: fromNDArray shares the memory, copyFromNDArray copies."""

import gc
import sys
import weakref

import numpy as np
import pytest

from cuemol import internal


def test_from_ndarray_shares_memory():
    arr = np.arange(10, dtype="float32")
    ba = internal.fromNDArray(arr)
    assert [ba.getAtF(i) for i in range(10)] == list(arr)

    ba.setAtF(0, 10.0)
    assert arr[0] == 10.0
    arr[1] = 200.0
    assert ba.getAtF(1) == 200.0


def test_copy_from_ndarray_does_not_share_memory():
    arr = np.arange(10, dtype="float32")
    ba = internal.copyFromNDArray(arr)
    assert [ba.getAtF(i) for i in range(10)] == list(arr)

    ba.setAtF(0, 10.0)
    assert arr[0] == 0.0
    arr[1] = 200.0
    assert ba.getAtF(1) == 1.0


@pytest.mark.parametrize("size", [0, 10])
def test_from_ndarray_holds_one_reference_until_the_last_wrapper_goes(size):
    arr = np.arange(size, dtype="float32")
    initial = sys.getrefcount(arr)

    ba = internal.fromNDArray(arr)
    assert internal.getRefCount(ba) == 1
    assert sys.getrefcount(arr) == initial + 1

    # a second wrapper shares the ByteArray, not the array
    copied = internal.copyObj(ba)
    assert internal.getRefCount(ba) == 2
    assert sys.getrefcount(arr) == initial + 1

    del copied
    gc.collect()
    assert internal.getRefCount(ba) == 1
    assert sys.getrefcount(arr) == initial + 1

    del ba
    gc.collect()
    assert sys.getrefcount(arr) == initial


def test_from_ndarray_of_a_view_keeps_the_base_alive():
    base = np.arange(10, dtype="float32")
    weak = weakref.ref(base)
    ba = internal.fromNDArray(base[1:4])

    del base
    gc.collect()
    assert weak() is not None
    assert ba.getAtF(0) == 1.0

    del ba
    gc.collect()
    assert weak() is None


def test_from_ndarray_rejects_a_layout_it_cannot_share():
    arr = np.arange(6, dtype=np.float64)
    with pytest.raises(ValueError, match="C-contiguous"):
        internal.fromNDArray(arr[::2])
    with pytest.raises(ValueError, match="native byte order"):
        internal.fromNDArray(arr.astype(arr.dtype.newbyteorder()))
