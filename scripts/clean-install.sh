#!/usr/bin/env bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

bash "$DIR/clean-modules.sh"

echo "Removing bun.lock..."
rm -f bun.lock

echo "Installing..."
bun install
