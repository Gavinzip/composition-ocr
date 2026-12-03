"""One isolated benchmark process, so Paddle thread options cannot leak between runs."""
import json
import sys
import time
from pathlib import Path
import numpy as np
from app.services.ocr_engine import engine


if __name__=='__main__':
    data=np.load(sys.argv[1]);crops=[data[key] for key in data.files]
    started=time.perf_counter()
    cold=engine.recognize(crops)
    cold_seconds=time.perf_counter()-started
    times=[]
    for _ in range(2):
        engine.cache.clear()
        started=time.perf_counter();predictions=engine.recognize(crops);times.append(time.perf_counter()-started)
    engine.close()
    Path(sys.argv[2]).write_text(json.dumps(dict(seconds=min(times),cold_seconds=cold_seconds,predictions=predictions)),encoding='utf-8')
