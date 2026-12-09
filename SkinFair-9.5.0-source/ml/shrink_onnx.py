"""Makes the phone's ONNX models smaller without changing how they compute.

Weight-only half precision: every large float32 weight is stored as float16 and turned back into float32 by a Cast
node when the model loads, so all arithmetic still runs in float32 (only the stored weights are rounded to about
3 decimal digits). Inputs, outputs and the int8 parts are untouched.

    python ml/shrink_onnx.py in.onnx out.onnx [--min-size 1024]
"""
from __future__ import annotations

import argparse

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


def shrink(src: str, dst: str, min_size: int = 1024) -> tuple[int, int]:
    m = onnx.load(src)
    g = m.graph
    new_inits, casts = [], []
    for init in g.initializer:
        if init.data_type == TensorProto.FLOAT and int(np.prod(init.dims or [1])) >= min_size:
            w = numpy_helper.to_array(init)
            if np.abs(w).max() < 65000:  # fits in float16
                h = numpy_helper.from_array(w.astype(np.float16), init.name + "__fp16")
                new_inits.append(h)
                casts.append(helper.make_node("Cast", [h.name], [init.name], to=TensorProto.FLOAT, name=init.name + "__cast"))
                continue
        new_inits.append(init)
    del g.initializer[:]
    g.initializer.extend(new_inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(casts + nodes)
    onnx.checker.check_model(m)
    onnx.save(m, dst)
    import os
    return os.path.getsize(src), os.path.getsize(dst)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--min-size", type=int, default=1024)
    a = ap.parse_args()
    s, d = shrink(a.src, a.dst, a.min_size)
    print(f"{a.src}: {s / 1e6:.1f} MB -> {d / 1e6:.1f} MB")
