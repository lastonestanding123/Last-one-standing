#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then echo "Node.js is not installed. Get the LTS version from https://nodejs.org then run this again."; read -p "Press Enter to close"; exit 1; fi
[ -d node_modules ] || { echo "Installing, one time only..."; npm install; }
echo
read -p "Paste your YouTube live link, or type fake to test without YouTube: " LINK
node server.js "$LINK"
