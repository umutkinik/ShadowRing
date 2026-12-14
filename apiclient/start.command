#!/bin/bash
# macOS: Finder'da çift tıklayarak Postacı'yı başlatır.
cd "$(dirname "$0")" || exit 1
exec python3 server.py
