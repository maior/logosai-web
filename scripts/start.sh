#!/bin/bash

# logos_web 시작 스크립트
# Usage: ./scripts/start.sh

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
LOGOS_ROOT="$(dirname "$PROJECT_DIR")"
PID_FILE="$PROJECT_DIR/logs/logos_web.pid"
LOG_FILE="$PROJECT_DIR/logs/logos_web.log"
PORT=8010

cd "$PROJECT_DIR"

# 로그 디렉토리 생성
mkdir -p "$PROJECT_DIR/logs"

# 이미 실행 중인지 확인
if [ -f "$PID_FILE" ]; then
    OLD_PID=$(cat "$PID_FILE")
    if ps -p "$OLD_PID" > /dev/null 2>&1; then
        echo "logos_web이 이미 실행 중입니다 (PID: $OLD_PID)"
        echo "중지하려면: ./scripts/stop.sh"
        exit 1
    else
        rm -f "$PID_FILE"
    fi
fi

# 포트가 사용 중인지 확인
if lsof -i :$PORT -sTCP:LISTEN > /dev/null 2>&1; then
    echo "⚠️  포트 $PORT이 이미 사용 중입니다"
    lsof -i :$PORT -sTCP:LISTEN
    echo ""
    echo "기존 프로세스를 종료하고 시작하려면: ./scripts/restart.sh"
    exit 1
fi

# 실행 모드 — 기본 production (2026-07-19).
#   dev 서버(Turbopack)는 개당 500MB~1.5GB 를 쓴다. Next 앱 3개를 dev 로
#   띄우면 16GB 머신에서 스왑 4.4GB/여유 64MB 까지 몰려, macOS jetsam 이
#   메모리 상위 프로세스부터 정리해 Node 서비스만 골라 죽었다 (실측:
#   Python 서비스는 11시간 생존, Next 3종만 전부 사망).
#   production 빌드는 파일 감시·HMR 이 없어 메모리를 1/3~1/5 만 쓴다.
#   개발 중 HMR 이 필요하면: ./scripts/start.sh --dev
MODE="production"
if [ "${1:-}" = "--dev" ] || [ "${LOGOS_WEB_DEV:-}" = "true" ]; then
    MODE="dev"
fi

echo "🚀 logos_web 시작 중... (모드: $MODE)"
echo "   포트: $PORT"
echo "   로그: $LOG_FILE"

# 세션 분리 실행 — nohup 만으로는 다른 창의 세션 정리 시 SIGTERM 으로
# 함께 죽었다 (2026-07-19 실측). scripts/daemonize.sh 가 새 세션을 만든다.
if [ "$MODE" = "dev" ]; then
    NEW_PID=$("$LOGOS_ROOT/scripts/daemonize.sh" "$LOG_FILE" npm run dev -- -p $PORT)
else
    if [ ! -d "$PROJECT_DIR/.next" ]; then
        echo "   📦 빌드 산출물이 없어 먼저 빌드합니다 (최초 1회)..."
        (cd "$PROJECT_DIR" && npm run build >> "$LOG_FILE" 2>&1) || {
            echo "   ❌ 빌드 실패 — 로그 확인: $LOG_FILE"; exit 1; }
    fi
    NEW_PID=$("$LOGOS_ROOT/scripts/daemonize.sh" "$LOG_FILE" npm run start -- -p $PORT)
fi

# PID 저장
echo $NEW_PID > "$PID_FILE"

# 서버 시작 대기
sleep 3

# 시작 확인
if ps -p $NEW_PID > /dev/null 2>&1; then
    echo "✅ logos_web 시작 완료 (PID: $NEW_PID)"
    echo "   URL: http://localhost:$PORT"
else
    echo "❌ logos_web 시작 실패"
    cat "$LOG_FILE" | tail -20
    rm -f "$PID_FILE"
    exit 1
fi
