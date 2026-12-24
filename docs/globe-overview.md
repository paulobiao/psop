# Globe overview (layer 1) and site page (layer 2)

The Overview opens on a dotted globe. The globe is navigation: sites are
markers in their real state colour, the client/site list sits beside it, and
clicking a site rotates the globe to it, dives in, and opens that site's page
(topology, priorities, fleet, alerts scoped to the site). "All sites" returns
to the globe.

## Location honesty

The backend has no latitude/longitude on sites yet. A marker is placed only
when the site name or address matches a known city (see
`apps/dashboard/src/globeSites.ts`); every other site stays in the list as
"Location not set" with no marker. PSOP never invents a coordinate.

To place every client exactly, add optional `latitude`/`longitude` to the
site record (API + cadastro form) and prefer those values in
`resolveSiteLocation`.

## Per-client personalization

The site page already carries the site/organization name and code as its
header. Logo and brand colour per client are not supported by the backend
yet: they need fields on the organization (logo URL, accent colour) plus an
admin form. Until then nothing is faked — no invented logo, no invented
colour.
