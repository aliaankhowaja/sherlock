# Thin wrapper: the real logic is in scripts/*.sh, so `bash scripts/<name>.sh` works without make.
SHELL := bash
.DEFAULT_GOAL := help
export PORT ?= 3000
EXAMPLE ?= course-advisor
# `python3` can be the Microsoft Store stub on Windows: use it only if it runs.
PY ?= $(shell python3 -c "" >/dev/null 2>&1 && echo python3 || echo python)
PANEL = $(PY) scripts/panel.py --example $(EXAMPLE)

.PHONY: help setup doctor demo demo-stop demo-status test test-fast eval g1-eval g1-public serve clean \
	panel-setup panel-ui panel-stories panel-story panel-why panel-reset panel-check

help: ## Show this list
	@grep -hE '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'
	@echo ""
	@echo "  Options: PORT=3100 make demo   (web app port, default 3000)   OPEN=0 make demo   (do not open a browser)"
	@echo "           EXAMPLE=refund-assistant make panel-setup   (panel demo example, default course-advisor)"

setup: ## Check tools, install dependencies, build the UI and the sherlock binary (run once)
	@bash scripts/setup.sh

doctor: ## Check tools, versions and free ports; prints a fix for each problem
	@bash scripts/doctor.sh

demo: ## Start the demo (teams + recorded runs + web app) and open it in the browser
	@bash scripts/demo.sh

demo-stop: ## Stop the demo servers
	@bash scripts/demo-stop.sh

demo-status: ## Show whether the demo is running
	@bash scripts/demo.sh status

test: ## Full pre-deploy gate (about 10 minutes, includes the 5-minute evaluation)
	@bash scripts/test.sh

test-fast: ## Quick checks: no evaluation, no live servers (a few minutes)
	@bash scripts/test-fast.sh

eval: ## Regenerate the evaluation tables in docs/eval (about 5 minutes)
	uv run --project python/sherlock python eval/run_eval.py --out docs/eval

g1-eval: ## G1 Laya evaluation and ship decision (needs LAYA_API_KEY with credits, ~$0.12, ~30 minutes)
	@bash scripts/g1-eval.sh

g1-public: ## Final G1 Laya ordering run on the 5,032 public traces (local A100), then shuts this machine down
	@bash scripts/g1-public.sh

serve: ## Dev server against your own `langgraph dev` on :2024 (port $(PORT))
	cargo run -p cli -- serve --port $(PORT)

clean: demo-stop ## Stop the demo and delete .sherlock-demo/
	rm -rf .sherlock-demo

panel-setup: ## Panel demo, once: install, make ~/sherlock-demo/<example>, record and accept good runs
	@$(PANEL) setup

panel-ui: ## Panel demo: the web app on the demo project
	@$(PANEL) ui

panel-stories: ## Panel demo: the stories, and which test to open for each
	@$(PANEL) stories

panel-story: ## Panel demo: reset, test, plant a story's bug, test again: make panel-story STORY=fees-v2-4
	@$(PANEL) story $(STORY)

panel-why: ## Panel demo: diagnose a failed test in the terminal: make panel-why TEST=ayesha-ai-databases-se
	@$(PANEL) why $(TEST)

panel-reset: ## Panel demo: back to the last good commit
	@$(PANEL) reset

panel-check: ## Panel demo: play every story in a throwaway folder and check the answers (a few minutes)
	@$(PANEL) check
