default:
    @just --list

swarm count model budget prompt:
    bun run swarm {{quote(count)}} {{quote(model)}} {{quote(budget)}} {{quote(prompt)}}

web:
    bun run web

worker:
    bun run worker

doctor:
    bun run doctor

test:
    bun test

check:
    bun run typecheck
    bun run build

podman_connection := env("SWARM_PODMAN_CONNECTION", if os() == "macos" { "podman-machine-default" } else { "" })
podman_flags := if podman_connection == "" { "" } else { " --connection " + quote(podman_connection) }

sandbox-build:
    podman{{podman_flags}} build --tag localhost/simpleswarm-sandbox:1 --file tooling/sandbox/Dockerfile .
