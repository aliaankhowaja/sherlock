# Thin wrapper: the real logic is in scripts/*.sh, so `bash scripts/<name>.sh` works without make.
SHELL := bash
.DEFAULT_GOAL := help
export PORT ?= 3000
NAME ?= exam-grader
# `python3` can be the Microsoft Store stub on Windows: use it only if it runs.
PY ?= $(shell python3 -c "" >/dev/null 2>&1 && echo python3 || echo python)

.PHONY: help install example break why stories reset setup doctor demo demo-stop demo-status test test-fast eval g1-eval g1-public serve clean

help: ## Show this list
	@grep -hE '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'
	@echo ""
	@echo "  Options: PORT=3100 make demo   (web app port, default 3000)   OPEN=0 make demo   (do not open a browser)"
	@echo "  Examples: make example   then, in another terminal: make break STORY=strict-grader / make why T=eli-no-examples / make reset"
	@echo "            Default example: exam-grader. Another: add NAME=lunch-order to each command. List them: python scripts/example.py"

install: ## Install Sherlock on this machine (web app, sherlock binary, engine, PATH); safe to run again
	@$(PY) scripts/install.py

example: ## Set up the example app once and open it in Sherlock (default exam-grader; NAME=lunch-order for another)
	@$(PY) scripts/example.py $(NAME) --port $(PORT) $(if $(filter 0,$(OPEN)),--no-open,)

break: ## Plant a story's break and run the tests: make break STORY=strict-grader
	@$(PY) scripts/example.py $(NAME) break $(STORY)

why: ## Explain a failed test in the terminal: make why T=eli-no-examples
	@$(PY) scripts/example.py $(NAME) why $(T)

stories: ## List the stories, the test to open for each, and what Sherlock should say
	@$(PY) scripts/example.py $(NAME) stories

reset: ## Undo the break and run the tests again
	@$(PY) scripts/example.py $(NAME) reset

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
