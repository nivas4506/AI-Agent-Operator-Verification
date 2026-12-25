FROM python:3.12-slim

WORKDIR /app

COPY apps/demo-agent/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY apps/demo-agent/agent.py ./

ENTRYPOINT ["python", "agent.py"]
