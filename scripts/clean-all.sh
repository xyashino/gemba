#!/usr/bin/env bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

bash "$DIR/clean-turbo.sh"
bash "$DIR/clean-modules.sh"
