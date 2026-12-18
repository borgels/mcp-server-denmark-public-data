# Changelog

## 0.1.1

- `dkdata_address` and `dkdata_property` work again. Datafordeler no longer
  answers DAR, MAT and VUR at `v1` (404); the tools now ask `DAR/v2`,
  `BBR/v2`, `MAT/v2` and `VUR/v2`, the versions in operation, as
  `dkdata_company` already asks `CVR/v2`. The queries are unchanged: every
  field they read is in Datafordeler's published schemas.

## 0.1.0

First version. Twelve read tools for Danish public data, from the template's
hardened transports, gateway, policy and audit:

- Companies in CVR (Datafordeler, `CVR/v2`): `dkdata_company`, by CVR number
  or P-number. No people.
- Addresses and property (Datafordeler, DAR, BBR, MAT and VUR):
  `dkdata_address` and `dkdata_property`.
- Public tenders (TED Search API v3): `dkdata_tenders` and `dkdata_tender`.
- Statistics Denmark: `dkdata_index_adjust`, `dkdata_statistics_find` and
  `dkdata_statistics_get`.
- DMI: `dkdata_weather_history` and `dkdata_weather_forecast`.
- Energi Data Service: `dkdata_electricity_prices` and
  `dkdata_co2_emissions`.

Every answer has a fixed form (`outputSchema`) and names its source. The
Datafordeler key is optional; without it the company and property tools say
so and the rest work.
