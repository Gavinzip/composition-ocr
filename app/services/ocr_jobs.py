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

    def submit(self,work,*,timing_group=None,owner=None):
        with self.lock:
            self._expire()
            if len(self.records)>=self.limit:
                done=[key for key,r in self.records.items() if r['status'] in ('completed','failed')]
                if done:del self.records[done[0]]
                else:raise ValueError('辨識工作已滿，請稍後重試')
            key=uuid.uuid4().hex
            self.records[key]={'_owner':owner,'job_id':key,'status':'queued','stage':'queued','completed':0,'total':0,'started':time.monotonic(),
                               '_timing_group':ocr_timing.group_name(timing_group) if timing_group else None,'_stages':{}}
        self.executor.submit(self._run,key,work)
        return key

    def _run(self,key,work):
        with self.lock:
            record=self.records[key]
            record['_run_started']=time.monotonic()

        def progress(stage,completed,total,*,overall_completed=0,overall_total=0,scan_layout=None,scan_paper=None,read_positions=None):
            lookup=None
            with self.lock:
                record=self.records[key]
                now=time.monotonic()
                if record['stage']!=stage:
                    if 'stage_started' in record:
                        previous=record['stage'];record['_stages'][previous]=record['_stages'].get(previous,0)+now-record['stage_started']
                    record['stage_started']=now
                    if stage=='cells' and record['_timing_group']:
                        columns=overall_total-total
                        column_hits=record.get('cached_inputs') or 0
                        record['_timing_group']+=f'|cells-v1|{columns}|{columns-column_hits}|{total}|{total-completed}'
                        if completed<total:
                            lookup=record['_timing_group']
                    record.update(_eta_end=None,estimate_samples=0,estimate_basis=None,
                                  cached_inputs=completed if stage in ('columns','cells') else None)
                if stage=='cells':
                    done=completed-record['cached_inputs']
                    if completed>=total:
                        record.update(_eta_end=None,estimate_basis=None)
                    elif done:
                        elapsed=now-record['stage_started']
                        remaining=elapsed*(total-completed)/done
                        record.update(_eta_end=now+remaining,estimate_basis='pace')
                record.update(status='running',stage=stage,completed=completed,total=total,read_positions=read_positions,
                              overall_completed=overall_completed,overall_total=overall_total)
                if scan_layout is not None:
                    record['scan_layout'] = scan_layout
                    record['scan_paper'] = scan_paper
            if lookup:
                try:
                    estimate,samples=ocr_timing.estimate_cells(lookup)
                    with self.lock:
                        record['estimate_samples']=samples
                        if estimate is not None:
                            record.update(_eta_end=now+estimate,estimate_basis='history')
                except Exception:logging.warning('OCR timing estimate unavailable',exc_info=True)
        progress('preparing',0,0)
        try:
            result=work(progress)
            finished=time.monotonic()
            with self.lock:
                record=self.records[key]
                group=record['_timing_group']
                record['_stages'][record['stage']]=record['_stages'].get(record['stage'],0)+finished-record['stage_started']
                stages=dict(record['_stages']);seconds=finished-record['_run_started']
            if group:
                try:ocr_timing.save(group,seconds,result,stages)
                except Exception:logging.warning('OCR timing persistence unavailable',exc_info=True)
            with self.lock:
                record.pop('scan_paper',None)
                record.update(status='completed',result=result,finished=finished)
        except HTTPException as exc:
            detail=exc.detail if isinstance(exc.detail,dict) else {'message':str(exc.detail)}
            with self.lock:
                self.records[key].update(status='failed',error=detail.get('message','辨識失敗'),
                                         http_status=exc.status_code,error_code=detail.get('code'),finished=time.monotonic())
        except Exception:
            logging.exception('Background OCR failed')
            with self.lock:self.records[key].update(status='failed',error='OCR 辨識失敗，請重新辨識；若持續失敗，請檢查部署記錄。',finished=time.monotonic())

    def get(self,key,*,owner=None):
        with self.lock:
            self._expire()
            record=self.records.get(key)
            if not record or record.get('_owner')!=owner:return None
            end=record.get('finished',time.monotonic())
            deadline=record.get('_eta_end')
            remaining=deadline-end if deadline is not None and record['status']=='running' else None
            if remaining is not None and remaining<1:
                remaining=None
            return {k:v for k,v in record.items() if k not in ('started','finished','stage_started') and not k.startswith('_')} | {
                'estimate_basis':record.get('estimate_basis') if remaining is not None else None,
                'estimated_remaining_seconds':round(remaining,1) if remaining is not None else None,
                'elapsed_seconds':round(end-record['started'],1),
                'stage_elapsed_seconds':round(end-record.get('stage_started',record['started']),1)}

    def close(self):
        self.executor.shutdown(wait=False,cancel_futures=True)


jobs=OCRJobs()
