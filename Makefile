SHELL := bash
.ONESHELL:
.SILENT:
.SHELLFLAGS := -euo pipefail -c

# one shell command, because the GNU Make 3.81 that ships with macOS ignores .ONESHELL and .SHELLFLAGS
define docker-compose-run
	set -e; \
	docker compose build; \
	exit_status=0; \
	docker compose run --service-ports --rm $(1) || exit_status=$$?; \
	if [ "$$exit_status" -ne 0 ]; then docker compose ps; docker compose logs; fi; \
	docker compose down; \
	exit $$exit_status
endef

# run the watcher and dev server in Docker on http://localhost:8080
dev:
	$(call docker-compose-run,dev)
.PHONY: dev

# render the site into public/ in Docker
build:
	$(call docker-compose-run,build)
.PHONY: build

# build, then print every CV variant to PDF through Gotenberg
pdf:
	$(call docker-compose-run,pdf)
.PHONY: pdf

# copy public/ into pages/ for GitHub Pages
pages:
	$(call docker-compose-run,pages)
.PHONY: pages

# stop containers and delete the build output
clean:
	docker compose down --remove-orphans 2>/dev/null || true
	rm -rf public
	rm -rf pages
.PHONY: clean

# vendor the shared icons from ../resources into shared/ (commit the result)
sync-resources:
	node shared/sync-resources.js
.PHONY: sync-resources

# list these targets
help:
	awk '/^# /{d=substr($$0,3)} /^[a-z-]+:/{sub(":.*","",$$1); printf "%-15s %s\n",$$1,d}' Makefile
	echo "Sheets: cheat codesthings cv"
.PHONY: help
