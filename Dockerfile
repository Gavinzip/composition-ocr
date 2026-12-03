FROM python:3.11-slim
WORKDIR /app
ENV SITE_ADMIN_ONLY=true PYTHONUNBUFFERED=1 PORT=8080 PADDLE_PDX_MODEL_SOURCE=BOS
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements*.txt ./
# PaddleX checks contrib package metadata; keep it and override cv2 with headless binaries.
RUN pip install --no-cache-dir -r requirements-ocr.txt \
    && pip install --no-cache-dir --force-reinstall --no-deps opencv-contrib-python-headless==4.10.0.84
RUN python -c "import cv2; from importlib.metadata import version; assert version('opencv-contrib-python') == '4.10.0.84'; assert 'NONE' in cv2.getBuildInformation().split('GUI:')[1].splitlines()[0]"
# Download the recognition weights during build, rather than the first student's request.
RUN python -c "from paddleocr import TextRecognition; TextRecognition(model_name='PP-OCRv5_server_rec', device='cpu', enable_mkldnn=False, cpu_threads=1)"
COPY app ./app
COPY static ./static
COPY sheet_templates ./sheet_templates
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1"]
