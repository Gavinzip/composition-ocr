"""Windows CPU and memory detection; no optional dependency needed."""
import ctypes
import json
import os
import subprocess


def detect():
    logical=os.cpu_count() or 1
    physical=max(1,logical//2)
    name='unknown'
    if os.name=='nt':
        command='Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors | ConvertTo-Json -Compress'
        try:
            rows=json.loads(subprocess.check_output(['powershell','-NoProfile','-Command',command],creationflags=0x08000000,timeout=15).decode('utf-8-sig'))
            if isinstance(rows,dict):rows=[rows]
            physical=sum(r['NumberOfCores'] for r in rows)
            logical=sum(r['NumberOfLogicalProcessors'] for r in rows)
            name=' / '.join(r['Name'] for r in rows)
        except (OSError,ValueError,subprocess.SubprocessError):pass
        class Memory(ctypes.Structure):
            _fields_=[('length',ctypes.c_ulong),('load',ctypes.c_ulong)]+[(key,ctypes.c_ulonglong) for key in ('total','available','page_total','page_available','virtual_total','virtual_available','extended')]
        memory=Memory();memory.length=ctypes.sizeof(memory)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(memory)):raise OSError('Unable to detect RAM')
        total,available=memory.total/2**30,memory.available/2**30
    else:
        total,available=16.,8.
    return dict(cpu=name,physical_cores=physical,logical_threads=logical,ram_gb=round(total,1),available_gb=round(available,1))


def candidates(hardware,profile):
    high=profile in ('auto','high') and hardware['logical_threads']>=20 and hardware['ram_gb']>=31 and hardware['available_gb']>=20
    cap=min(12 if high else 6,max(1,(hardware['physical_cores']-1)//2 if high else hardware['physical_cores']-1))
    options=[dict(threads=t,batch=8 if high else 16,workers=2 if high else 1,mkldnn=0)
             for t in sorted({min(2,cap),min(4,cap),cap})]
    return ('high' if high else 'standard'),options
