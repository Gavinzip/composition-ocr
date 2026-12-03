"""Short HTTP requests around long CPU inference; records expire in memory."""
import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from fastapi import HTTPException
from app.services import ocr_timing


class OCRJobs:
    def __init__(self, limit=16, ttl=1800, workers=1):
        self.limit=limit;self.ttl=ttl
        self.records={};self.lock=threading.Lock()
        self.executor=ThreadPoolExecutor(max_workers=max(1,min(10,workers)),thread_name_prefix='ocr-jobs')

    def configure(self,workers):
        with self.lock:
            if any(r['status'] in ('queued','running') for r in self.records.values()):
                raise RuntimeError('不可在辨識途中切換並行配置')
            previous=self.executor
            self.executor=ThreadPoolExecutor(max_workers=max(1,min(10,workers)),thread_name_prefix='ocr-jobs')
        previous.shutdown(wait=False,cancel_futures=True)

    def _expire(self):
        now=time.monotonic()
        for key in list(self.records):
            record=self.records[key]
            if record['status'] in ('completed','failed') and now-record['finished']>self.ttl:
                del self.records[key]

    def submit(self,work,*,timing_group=None):
        with self.lock:
            self._expire()
            if len(self.records)>=self.limit:
                done=[key for key,r in self.records.items() if r['status'] in ('completed','failed')]
                if done:del self.records[done[0]]
                else:raise ValueError('辨識工作已滿，請稍後重試')
            key=uuid.uuid4().hex
            self.records[key]={'job_id':key,'status':'queued','stage':'queued','completed':0,'total':0,'started':time.monotonic(),
                               '_timing_group':ocr_timing.group_name(timing_group) if timing_group else None,'_stages':{}}
        self.executor.submit(self._run,key,work)
        return key

    def _run(self,key,work):
        with self.lock:
            record=self.records[key]
            record['_run_started']=time.monotonic()
            group=record['_timing_group']
        if group:
            try:
                estimate,samples=ocr_timing.estimate(group)
                with self.lock:self.records[key].update(_estimated_total=estimate,estimate_samples=samples)
            except Exception:logging.warning('OCR timing estimate unavailable',exc_info=True)
        def progress(stage,completed,total,*,overall_completed=0,overall_total=0):
            with self.lock:
                record=self.records[key]
                if record['stage']!=stage:
                    now=time.monotonic()
                    if 'stage_started' in record:
                        previous=record['stage'];record['_stages'][previous]=record['_stages'].get(previous,0)+now-record['stage_started']
                    record['stage_started']=now
                record.update(status='running',stage=stage,completed=completed,total=total,
                              overall_completed=overall_completed,overall_total=overall_total)
        progress('preparing',0,0)
        try:
            result=work(progress)
            finished=time.monotonic()
            with self.lock:
                record=self.records[key]
                record['_stages'][record['stage']]=record['_stages'].get(record['stage'],0)+finished-record['stage_started']
                stages=dict(record['_stages']);seconds=finished-record['_run_started']
            if group:
                try:ocr_timing.save(group,seconds,result,stages)
                except Exception:logging.warning('OCR timing persistence unavailable',exc_info=True)
            with self.lock:self.records[key].update(status='completed',result=result,finished=finished)
        except HTTPException as exc:
            with self.lock:self.records[key].update(status='failed',error=str(exc.detail),finished=time.monotonic())
        except Exception:
            logging.exception('Background OCR failed')
            with self.lock:self.records[key].update(status='failed',error='OCR 辨識失敗，請重新辨識；若持續失敗，請檢查部署記錄。',finished=time.monotonic())

    def get(self,key):
        with self.lock:
            self._expire()
            record=self.records.get(key)
            if not record:return None
            end=record.get('finished',time.monotonic())
            estimated=record.get('_estimated_total')
            remaining=max(0,estimated-(end-record['_run_started'])) if estimated is not None and record['status']=='running' else None
            return {k:v for k,v in record.items() if k not in ('started','finished','stage_started') and not k.startswith('_')} | {
                'estimated_remaining_seconds':round(remaining,1) if remaining is not None else None,
                'elapsed_seconds':round(end-record['started'],1),
                'stage_elapsed_seconds':round(end-record.get('stage_started',record['started']),1)}

    def close(self):
        self.executor.shutdown(wait=False,cancel_futures=True)


jobs=OCRJobs()
