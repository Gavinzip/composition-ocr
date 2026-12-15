import multiprocessing
import os
import hashlib
from collections import OrderedDict
import threading
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool

_model = None
_accelerated = None


def cpu_threads():
    available = len(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else os.cpu_count() or 1
    try:
        from pathlib import Path
        quota, period = Path('/sys/fs/cgroup/cpu.max').read_text().split()
        if quota != 'max':
            available = min(available, max(1, (int(quota)+int(period)-1)//int(period)))
    except (OSError, ValueError):
        pass
    return max(1, min(available, int(os.getenv('OCR_CPU_THREADS', '4'))))


def _load_model(accelerated):
    from paddleocr import TextRecognition
    local_model = os.getenv('OCR_MODEL_DIR')
    return TextRecognition(model_name="PP-OCRv5_server_rec", device="cpu",
                           **({'model_dir':local_model} if local_model else {}),
                           enable_mkldnn=accelerated, cpu_threads=cpu_threads())


def _predict(crops, safe=False):
    # Paddle initializes and runs in the worker's main thread, including on Windows.
    global _model, _accelerated
    if _model is None:
        # Windows keeps the proven path; Linux may use oneDNN with a safe fallback.
        _accelerated = not safe and os.getenv('OCR_MKLDNN', '1' if os.name!='nt' else '0') == '1'
        try:_model = _load_model(_accelerated)
        except Exception:
            if not _accelerated:raise
            _accelerated=False;_model=_load_model(False)
    try:
        output = list(_model.predict(input=crops, batch_size=len(crops)))
    except Exception:
        if not _accelerated:
            raise
        _accelerated = False
        _model = _load_model(False)
        output = list(_model.predict(input=crops, batch_size=len(crops)))
    if len(output) != len(crops):
        raise RuntimeError("OCR 回傳格數不一致")
    return [(str(result["rec_text"]), float(result["rec_score"])) for result in output]


class OCREngine:
    def __init__(self):
        self.executor = None
        self.lock = threading.Lock()
        self.cache = OrderedDict()

    def recognize(self, crops, progress=None):
        if not crops:
            return []
        with self.lock:
            if self.executor is None:
                self.executor = ProcessPoolExecutor(max_workers=max(1,min(2,int(os.getenv('OCR_WORKERS','1')))),
                    mp_context=multiprocessing.get_context("spawn"))
            executor=self.executor
            output = [None]*len(crops)
            pending = []
            for i,crop in enumerate(crops):
                key=hashlib.sha256(str(crop.shape).encode()+crop.tobytes()).digest()
                if key in self.cache:
                    output[i]=self.cache[key];self.cache.move_to_end(key)
                else:
                    pending.append((i,key,crop))
        # Locks protect only shared pool/cache state. Different manuscript jobs
        # can submit inference together, each retaining its own order/progress.
        completed=[i for i,value in enumerate(output) if value is not None]
        if progress: progress(completed,len(crops))
        pending.sort(key=lambda item:item[2].shape[1]/item[2].shape[0])
        batch_size=max(1,min(32,int(os.getenv('OCR_BATCH_SIZE','16'))))
        workers=max(1,min(2,int(os.getenv('OCR_WORKERS','1'))))
        for start in range(0,len(pending),batch_size*workers):
            groups=[pending[offset:offset+batch_size] for offset in range(start,min(start+batch_size*workers,len(pending)),batch_size)]
            try:
                futures=[executor.submit(_predict,[item[2] for item in batch]) for batch in groups]
                results=[future.result() for future in futures]
            except BrokenProcessPool:
                with self.lock:
                    if self.executor is executor:
                        executor.shutdown(wait=False,cancel_futures=True)
                        self.executor=ProcessPoolExecutor(max_workers=1,mp_context=multiprocessing.get_context('spawn'))
                    executor=self.executor
                results=[executor.submit(_predict,[item[2] for item in batch],True).result() for batch in groups]
            with self.lock:
                for batch,predictions in zip(groups,results):
                    for (i,key,_),prediction in zip(batch,predictions):
                        output[i]=prediction;self.cache[key]=prediction
                        completed.append(i)
                        if len(self.cache)>4096:self.cache.popitem(last=False)
            if progress:progress(completed,len(crops))
        return output

    def close(self):
        if self.executor is not None:
            self.executor.shutdown(wait=False, cancel_futures=True)
            self.executor = None


engine = OCREngine()
