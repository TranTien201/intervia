.PHONY: help setup run-dev run-mock run-backend mongo progress progress-check progress-dev

help:
	@echo "make setup        Install backend (uv sync) and web (npm install) dependencies"
	@echo "make run-dev      MongoDB + backend (port 8000) + web in hybrid mode (real API for auth, roles, cvs, jds)"
	@echo "make run-mock     Web only, every endpoint mocked (no backend, no MongoDB)"
	@echo "make run-backend  MongoDB + backend only"
	@echo "make progress-dev    Feature map UI (tools/progress), port 5174, rebuilds the data first"
	@echo "make progress        Rebuild the feature map data from docs/tasks + docs/features.yaml"
	@echo "make progress-check  Fail on orphan tasks or bad references in docs/features.yaml"

setup:
	cd backend && uv sync
	cd web && npm install

mongo:
	@docker start mongo >/dev/null || { echo "Cannot start the 'mongo' container. Is Docker running?"; exit 1; }

# Backend and web run side by side; Ctrl+C stops both.
run-dev: mongo
	@trap 'kill 0' INT TERM; \
	(cd backend && uv run uvicorn app.main:app --reload --port 8000) & \
	(cd web && npm run dev:hybrid) & \
	wait

run-mock:
	cd web && npm run dev:mock

run-backend: mongo
	cd backend && uv run uvicorn app.main:app --reload --port 8000

# Feature map (tools/progress): progress is read from the ticked boxes in docs/tasks/*.md.
progress:
	cd tools/progress && npm install --silent && npm run --silent data

progress-check:
	cd tools/progress && npm install --silent && npm run --silent check

progress-dev:
	cd tools/progress && npm install --silent && npm run dev
