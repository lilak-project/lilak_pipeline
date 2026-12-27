#!/bin/sh
# Makes the folder kubeboard reads the cluster with (default ~/.kubeboard), once read-only.yaml is in.
# Run by whoever has the cluster's kubectl, on the machine kubeboard runs on. Prints no token.
# Again when a kubelet's certificate changes (they last a year): the servers tab then says so.
set -eu
umask 077
DIR="${1:-$HOME/.kubeboard}"
mkdir -p "$DIR"
kubectl config view --minify -o 'jsonpath={.clusters[0].cluster.server}' > "$DIR/api"
kubectl -n kubeboard get secret kubeboard-token -o 'jsonpath={.data.token}' | base64 -d > "$DIR/token"
kubectl -n kubeboard get secret kubeboard-token -o 'jsonpath={.data.ca\.crt}' | base64 -d > "$DIR/ca.crt"
: > "$DIR/kubelets.pem.new"
for ip in $(kubectl get nodes -o 'jsonpath={.items[*].status.addresses[?(@.type=="InternalIP")].address}'); do
  # Trusted as they are now, seen from this machine; from then on another certificate is refused.
  openssl s_client -connect "$ip:10250" -showcerts </dev/null 2>/dev/null \
    | sed -n '/BEGIN CERTIFICATE/,/END CERTIFICATE/p' >> "$DIR/kubelets.pem.new"
done
mv "$DIR/kubelets.pem.new" "$DIR/kubelets.pem"
for f in api token ca.crt kubelets.pem; do
  [ -s "$DIR/$f" ] || { echo "connect: $DIR/$f is empty" >&2; exit 1; }
done
echo "connect: $DIR is ready ($(grep -c BEGIN "$DIR/kubelets.pem") kubelet certificates)"
