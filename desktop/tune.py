"""Measure safe hardware profiles using the same bundled model and handwriting crops."""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from desktop.hardware import detect,candidates


def select(root,data_dir,profile,force=False,status=None):
    hardware=detect();effective,options=candidates(hardware,profile)
    if status:status(dict(stage='detected',hardware=hardware,effective_profile=effective))
    key=hashlib.sha256(json.dumps([hardware['cpu'],hardware['physical_cores'],hardware['ram_gb'],effective,'v1-ppocrv5-3.0.3']).encode()).hexdigest()[:16]
    path=data_dir/('performance-'+key+'.json')
    if path.exists() and not force:
        record=json.loads(path.read_text(encoding='utf-8'))
        chosen=record['selected']
        # A previous high-end choice is never reused after memory pressure forces downgrade.
        if chosen in options:
            record['requested_profile']=profile;record['hardware']=hardware
            return record
    import cv2
    import numpy as np
    from app.services.image_processor import normalize
    from app.services.grid_detector import build_grid
    from app.services.cell_segmenter import crop_cell
    manifest=json.loads((root/'static/samples/manifest.json').read_text(encoding='utf-8'))
    sample=next(s for s in manifest if s['id']=='alishan')
    template=json.loads((root/'sheet_templates/composition_400.json').read_text(encoding='utf-8'))
    image=cv2.imdecode(np.fromfile(root/'static/samples/alishan.png',dtype=np.uint8),cv2.IMREAD_COLOR)
    height,width=image.shape[:2]
    corners=[[x*width,y*height] for x,y in sample['corners_normalized']]
    normalized,_=normalize(image,corners,template)
    cells=build_grid(template)
    # A fixed mixture of handwriting, punctuation, blank and grid-title crops.
    crops=[crop_cell(normalized,c['bbox']) for c in cells[::20]][:16]
    inputs=data_dir/'benchmark-crops.npz';np.savez(inputs,**{'c'+str(i):c for i,c in enumerate(crops)})
    results=[];baseline=None
    for i,option in enumerate(options):
        if status:status(dict(stage='tuning',hardware=hardware,effective_profile=effective,current=i+1,total=len(options)))
        print('測速配置 '+str(i+1)+'/'+str(len(options))+': '+json.dumps(option),flush=True)
        target=data_dir/('benchmark-'+str(i)+'.json');env=os.environ.copy()
        env.update(OCR_CPU_THREADS=str(option['threads']),OCR_BATCH_SIZE=str(option['batch']),OCR_WORKERS=str(option['workers']),OCR_MKLDNN=str(option['mkldnn']))
        try:
            child=subprocess.Popen([sys.executable,'-m','desktop.benchmark_worker',str(inputs),str(target)],cwd=root,env=env,creationflags=0x08000000 if os.name=='nt' else 0)
            try:
                if child.wait(timeout=180)!=0:raise RuntimeError('benchmark process failed')
            except subprocess.TimeoutExpired:
                if os.name=='nt':subprocess.run(['taskkill','/PID',str(child.pid),'/T','/F'],capture_output=True,creationflags=0x08000000)
                else:child.kill()
                child.wait();raise
            result=json.loads(target.read_text(encoding='utf-8'))
            if baseline is None:baseline=result['predictions']
            matched=all(a[0]==b[0] and abs(a[1]-b[1])<0.001 for a,b in zip(baseline,result['predictions'])) and len(baseline)==len(result['predictions'])
            results.append(dict(config=option,seconds=result['seconds'],cold_seconds=result['cold_seconds'],consistent=matched))
        except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as exc:
            results.append(dict(config=option,error=type(exc).__name__,consistent=False))
    valid=[r for r in results if r['consistent']]
    if not valid:raise RuntimeError('所有測速配置失敗，請檢查本地執行記錄')
    chosen=min(valid,key=lambda r:r['seconds'])['config']
    record=dict(hardware=hardware,requested_profile=profile,effective_profile=effective,selected=chosen,benchmarks=results,method='16 fixed manuscript crops; fastest of measured consistent configurations; warm inference only')
    path.write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf-8')
    return record
