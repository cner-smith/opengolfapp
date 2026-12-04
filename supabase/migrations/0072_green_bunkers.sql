-- Greenside bunkers (#457): OSM golf=bunker rings within 15 m of the green's
-- edge, each an encoded polyline (core polyline.ts, same as `outline`). Null =
-- not looked up; an empty array = looked up, none. Written by the green-data
-- loader with the 2.0 load; read with the outlines (a few hundred bytes a green).
alter table public.green_maps
  add column bunkers text[],
  add constraint green_maps_bunkers_size check (bunkers is null or cardinality(bunkers) <= 40);
