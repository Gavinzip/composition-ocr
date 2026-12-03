"""Exercise real OCR in the portable server on a small generated manuscript grid."""
import json
import sys
from pathlib import Path
import cv2
import httpx
import numpy as np

if __name__=='__main__':
    base=sys.argv[1];source=np.load(sys.argv[2])
    image=np.full((1200,1200,3),255,np.uint8)
    for index,key in enumerate(source.files):
        crop=cv2.resize(source[key],(60,60));image[index*60:(index+1)*60,1140:1200]=crop
    for coordinate in range(0,1200,60):
        cv2.line(image,(coordinate,0),(coordinate,1199),(50,50,50),1)
        cv2.line(image,(0,coordinate),(1199,coordinate),(50,50,50),1)
    ok,encoded=cv2.imencode('.png',image);assert ok
    with httpx.Client(timeout=240) as client:
        assert client.get(base+'/health').json()['status']=='ok'
        performance=client.get(base+'/api/desktop-performance').json()
        response=client.post(base+'/api/analyze',files={'file':('portable-smoke.png',encoded.tobytes(),'image/png')},data={'template_id':'composition_400','title_column':'0','confirmed':'true','run_ocr':'true','corners':json.dumps([[0,0],[1199,0],[1199,1199],[0,1199]])})
        response.raise_for_status();result=response.json()
        assert result['ocr_completed'] and len(result['cells'])==400
        assert any(c['text'] for c in result['cells'])
        assert all(c['text']==c['ocr_text']==c['raw_text'] for c in result['cells'])
        target=Path('artifacts/desktop-portable-smoke.json');target.write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
        print(json.dumps({'profile':performance['effective_profile'],'config':performance['selected'],'cells':len(result['cells']),'nonempty':sum(bool(c['text']) for c in result['cells']),'seconds':result['timing']['total_seconds']},ensure_ascii=False))
