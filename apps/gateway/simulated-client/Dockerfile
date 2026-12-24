# Simulated remote client: one container = the client's site.
# Inside it, the synthetic DVR listens on loopback only and the agent
# (collector) is the only thing that talks out. Nothing is published
# inbound, exactly like a real client network behind NAT.
FROM python:3.12-slim
WORKDIR /agent
COPY asset_inventory.py child_device_discovery.py intelbras_cgi.py \
     intelbras_collector.py intelbras_preview.py mock_intelbras_dvr.py \
     recorder_inventory.py speco_n8nrl.py ./
COPY simulated-client/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && useradd --create-home agent
USER agent
ENTRYPOINT ["/entrypoint.sh"]
