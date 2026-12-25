FROM python:3.13-alpine

WORKDIR /app

RUN apk upgrade --no-cache \
  && adduser -D -u 10001 agent \
  && mkdir -p /app/keys \
  && chown -R agent:agent /app

COPY apps/demo-agent/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
  && pip uninstall -y pip \
  && rm -rf /root/.cache

COPY apps/demo-agent/agent.py ./

USER agent

ENTRYPOINT ["python", "agent.py"]
