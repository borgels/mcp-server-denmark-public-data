# Changelog

## 0.2.0

- TED list results now include deadline categories with available times: tenders, requests to participate, requests for additional information/questions (`additionalInformation`, BT-13) and answers to a preliminary market consultation (`marketConsultationAnswers`, BT-800). They also include buyer organisation/touchpoint email, phone and website, procurement documents and submission links, procedure type and Danish notice PDF links. CPV codes remain codes because TED Search supplies no labels.
- TED detail results add lot identifiers with null titles and an independent `lotTitles` list. Deadlines and links remain deduplicated notice-level lists: TED Search supplies no explicit lot references, and matching array lengths do not establish associations. Person-name fields are never requested.
- Added `dkdata_national_tenders` using udbud.dk's anonymous public website search, including below-threshold notices, CPV labels and procurement plans.
- Added live-shape fixtures and unit coverage for actionable tender data and national notices.

## 0.1.2

- `dkdata_property` finds an address given as text again. The DAR, BBR and
  MAT queries now set `registreringstid` as well as `virkningstid`, as
  Datafordeler requires for data valid now; with `virkningstid` alone it
  answers every registration, so one address came back several times and was
  refused as ambiguous. An address that still comes back more than once is
  kept once.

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
