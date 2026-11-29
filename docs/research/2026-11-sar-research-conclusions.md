# SAR Research – Conclusions for the Vision
 
Source: "SAR Coverage Tracking Product Research" (deep-research report, Nov 2026).
Status: Draft input for vision.md. Pending Product Owner review.
 
## Key Findings
 
1. **Core problem is trust in coverage, not dots on a map.** Smartphone GNSS error in urban canyons and wadis often reaches 10–15 m, with NLOS spikes of more than 100 m. Visual sweep width in poor conditions is about 22 m. Raw tracks can therefore mark unsearched lanes as covered.
2. **Connectivity loss is a critical, common condition**, for example in Judean Desert wadis. A cloud-only design fails in core terrain.
3. **Fragmented multi-agency C2** (Police, ZAKA, municipal units, K9, drones, civilians) causes duplicate and missed coverage. This is the top-ranked pain point.
4. **Israeli practice is largely analog:** paper forms, map markers, whiteboards, and WhatsApp. Police doctrine uses qualitative search polygons, not POA/POD math.
5. **Most searches resolve early** through reflex tasking (more than 90% internationally). The first minutes of an incident matter most.
6. **There are two types of field users:** vetted team members, and spontaneous civilians who arrive in the hundreds. They need different onboarding and different data access.
7. **Privacy and security weigh heavily.** Under Privacy Protection Law Amendment 13 (Aug 2025), a missing-person health or mental profile is Data of Special Sensitivity. More than 100 authorized users on such a database triggers the High Security Level. Police require an immediate stop of volunteer activity when criminal suspicion arises.
8. **Adoption paths differ.** Volunteer organizations and municipalities can run pilots quickly. Police adoption is centralized and requires accredited hosting, likely on-prem or a government cloud.
9. **Competitors** (CalTopo/SARTopo, TAK, D4H, SARTrack, ZYRNTOPO, ArcGIS) each cover part of the workflow. The report found no Israeli product. Reported gaps: uncertainty-aware coverage, cross-OS onboarding with offline support, Police-style data compartmentalization, and Hebrew/RTL localization.
10. **Phone tracking risks:** battery drain and OS termination of background tracking, especially on Android.
11. **Caves and tunnels** have no GNSS signal and no proven, benchmarked alternative. This is R&D territory.
## Implications for Vision (proposed, not yet decided)
 
- **Value proposition:** an honest, live, shared coverage picture that shows what was actually searched, with its uncertainty, across all participating teams.
- **First adopters:** volunteer SAR organizations and municipal rescue units. Police are a later target.
- **Deployment:** must not be locked to a public cloud. Self-hosted or local C2 deployment remains possible.
- **Offline-first:** a design principle from day one, even if implemented incrementally (device store-and-forward first, then a local C2 server, then mesh).
- **Fast incident start and fast volunteer join:** minutes, not hours. Join by link or QR code.
- **Coverage model:** v1 uses track buffers with a configurable sweep width and visible GNSS quality. Quantitative POD/POA comes later.
- **Data compartmentalization:** a restricted case-data domain, separate from field tasking data. Includes an incident-commander kill-switch, time-boxed tracking, and data purge on case closure.
- **Interoperability:** GPX/KML/GeoJSON from early versions; CoT/TAK later.
- **Location source abstraction is validated:** phone GPS, external Bluetooth GNSS, simulator, and later radios/APRS, Meshtastic, K9 or drone tracks.
- **3D is functional, not only visual:** terrain such as cliffs, wadis, and slopes drives coverage and safety decisions.
## Caveats
 
- The report was AI-generated. Product features, prices, and legal thresholds must be verified against primary sources before they are cited in formal docs.
- No Israeli field statistics (headcount, duration, area by terrain) are available. Interviews with practitioners are needed.
- Legal points are not legal advice. Controller status and retention periods require counsel.
 
