# Hosted copy of the tile dashboard

`index.html` here is a copy of `dashboard/index.html` (the source), so Vercel serves it at
`https://nihon-tairu-city.vercel.app/dashboard/`. The Vercel project's root is `city/`, so files outside it
are not uploaded. After changing `dashboard/index.html`, copy it here again before deploying:

    cp dashboard/index.html city/dashboard/index.html

Open it with the city feed:
- City view (zones and districts): `/dashboard/?view=city&city=https://nihon-tairu-city.vercel.app`
- Cluster view (one zone's tiles): `/dashboard/?cluster=https://nihon-tairu-city.vercel.app`
- Demo data: `/dashboard/?view=cluster&demo=1`

A real tile on the booth's network (plain http) can't be read from this https page; open the source file on the laptop for that.
