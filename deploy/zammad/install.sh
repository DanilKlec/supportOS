#!/usr/bin/env bash
# Installs a self-hosted Zammad (official docker compose stack) behind Caddy with HTTPS.
# Run as root on a fresh Ubuntu 22.04/24.04 server:
#   sudo bash install.sh [domain] [email-for-lets-encrypt]
# Without a domain, the address becomes zammad.<ip>.sslip.io. Works on amd64 and arm64
# (for example Oracle Cloud Always Free Ampere).
# Running it again keeps the database password and data, and updates the stack.
set -euo pipefail

DOMAIN="${1:-}"
ACME_EMAIL="${2:-}"
DIR=/opt/zammad
COMPOSE_REPO=https://github.com/zammad/zammad-docker-compose.git

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }

if [ -z "$DOMAIN" ]; then
	IP=$(curl -fs -H 'Metadata-Flavor: Google' \
		http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip || true)
	[ -n "$IP" ] || IP=$(curl -fs https://api.ipify.org)
	DOMAIN="zammad.${IP//./-}.sslip.io"
fi
echo "Zammad address: https://$DOMAIN"

mem_kb=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
if [ "$mem_kb" -lt 7000000 ] && ! swapon --show | grep -q .; then
	echo "Less than 8 GB of memory: adding a 4 GB swap file."
	fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
	grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Oracle Cloud Ubuntu images reject everything but SSH in iptables, on top of the cloud firewall.
if command -v iptables >/dev/null && iptables -S INPUT 2>/dev/null | grep -q -- '-j REJECT'; then
	for port in 80 443; do
		iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
	done
	command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || true
fi

# Elasticsearch needs this.
echo 'vm.max_map_count=262144' > /etc/sysctl.d/99-zammad.conf
sysctl -q -w vm.max_map_count=262144

if ! command -v docker >/dev/null; then
	apt-get update -q && apt-get install -yq ca-certificates curl git
	curl -fsSL https://get.docker.com | sh
fi
command -v git >/dev/null || apt-get install -yq git

if [ -d "$DIR/.git" ]; then
	git -C "$DIR" pull -q
else
	git clone -q "$COMPOSE_REPO" "$DIR"
fi
cd "$DIR"

if [ -f .env ]; then
	POSTGRES_PASS=$(sed -n 's/^POSTGRES_PASS=//p' .env)
fi
POSTGRES_PASS="${POSTGRES_PASS:-$(openssl rand -hex 24)}"
cat > .env <<ENV
POSTGRES_PASS=$POSTGRES_PASS
ZAMMAD_FQDN=$DOMAIN
ZAMMAD_HTTP_TYPE=https
NGINX_SERVER_SCHEME=https
NGINX_EXPOSE_PORT=127.0.0.1:8080
NGINX_CLIENT_MAX_BODY_SIZE=50M
ELASTICSEARCH_JAVA_OPTS=-Xms1g -Xmx1g
ENV
chmod 600 .env

docker compose pull -q
docker compose up -d

# Caddy takes the certificate from Let's Encrypt and renews it.
mkdir -p /opt/zammad-caddy
{
	[ -n "$ACME_EMAIL" ] && printf '{\n\temail %s\n}\n\n' "$ACME_EMAIL"
	cat <<CADDY
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:8080
}
CADDY
} > /opt/zammad-caddy/Caddyfile
docker rm -f zammad-caddy >/dev/null 2>&1 || true
docker run -d --name zammad-caddy --restart always --network host \
	-v /opt/zammad-caddy/Caddyfile:/etc/caddy/Caddyfile:ro \
	-v zammad-caddy-data:/data -v zammad-caddy-config:/config \
	caddy:2 >/dev/null

echo "Waiting for Zammad to start (first start takes 3-10 minutes)..."
for _ in $(seq 1 120); do
	if curl -fsk -o /dev/null "https://$DOMAIN/" --resolve "$DOMAIN:443:127.0.0.1"; then
		echo "Ready: https://$DOMAIN"
		exit 0
	fi
	sleep 10
done
echo "Zammad is still starting. Check with: cd $DIR && docker compose ps"
