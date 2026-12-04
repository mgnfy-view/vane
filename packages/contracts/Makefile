.PHONY: build deps test fmt fmt-check

build:
	forge build

deps:
	forge soldeer install --config-location foundry

test:
	forge test --ffi

fmt:
	forge fmt

fmt-check:
	forge fmt --check
