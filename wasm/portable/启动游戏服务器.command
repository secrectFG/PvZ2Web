#!/bin/bash

cd -- "$(dirname -- "$0")" || exit 1

if [ -x /usr/bin/python3 ]; then
  PVZ_PYTHON=/usr/bin/python3
elif command -v python3 >/dev/null 2>&1; then
  PVZ_PYTHON=$(command -v python3)
else
  echo "没有找到 Python 3，请先安装 Python 3。"
  read -r -p "按回车关闭窗口……"
  exit 1
fi

"$PVZ_PYTHON" -u serve.py "$@"
PVZ_RESULT=$?
if [ "$PVZ_RESULT" -ne 0 ]; then
  read -r -p "按回车关闭窗口……"
fi
exit "$PVZ_RESULT"
