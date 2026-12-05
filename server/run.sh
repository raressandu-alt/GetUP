#!/bin/sh
# Start the GETUP! laptop server (footage -> ~/GETUP-footage, dashboard -> http://localhost:8787)
cd "$(dirname "$0")"
[ -f macos-certs.pem ] || { security find-certificate -a -p /System/Library/Keychains/SystemRootCertificates.keychain /Library/Keychains/System.keychain > macos-certs.pem; cat "$(./.venv/bin/python -c 'import certifi;print(certifi.where())')" >> macos-certs.pem; }
export SSL_CERT_FILE="$PWD/macos-certs.pem" REQUESTS_CA_BUNDLE="$PWD/macos-certs.pem"
echo "Phone server URL:  http://$(ipconfig getifaddr en0):8787"
exec ./.venv/bin/uvicorn app:app --host 0.0.0.0 --port 8787
