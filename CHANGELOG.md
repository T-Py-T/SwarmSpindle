# Changelog

## Unreleased

- Upgraded Pi to 1.7.0 and replaced the retired GPT-5.5 with GPT-6.1 Sol at High (`gpt61`); each GPT request now reserves $7.17 instead of $16.26. Runs saved with GPT-5.5 still load but fail preflight. The spending guard now allowlists Pi 1.7's request shapes, refuses unaudited Anthropic beta features, prices 30-minute cache writes and turns off Pi's cache warmer.
- Removed internal tip-cite and readiness banners from documentation; added a best-effort Linux section to the README.
