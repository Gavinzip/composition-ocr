"""Initialize CPU runtime limits before importing image/OCR numerical libraries."""
import os

# On Windows the OCR worker can spin indefinitely with nested BLAS/OpenMP pools.
# Respect explicit operator settings and leave the verified Linux runtime alone.
if os.name == "nt":
    for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ.setdefault(variable, "1")
