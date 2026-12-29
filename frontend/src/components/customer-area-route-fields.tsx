'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { OperationField } from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';

interface AreaOption {
  id: number;
  name: string;
  routes: { id: number; name: string }[];
}

/** Areas and routes (Master Data → Areas & Routes) as dropdown options for customer forms. */
export function useAreaRouteOptions() {
  const [areas, setAreas] = useState<AreaOption[]>([]);

  useEffect(() => {
    let active = true;
    api
      .get<AreaOption[]>('/v1/customers/area-options')
      .then((response) => {
        if (active) setAreas(response.data || []);
      })
      // Area and route are optional, so the customer form stays usable without them.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return useMemo(
    () => ({
      areaOptions: areas.map((area) => ({ value: String(area.id), label: area.name })),
      /** Routes of one area; empty until an area is chosen. */
      routeOptions: (areaId: string | undefined) =>
        (areas.find((area) => String(area.id) === areaId)?.routes ?? []).map((route) => ({
          value: String(route.id),
          label: route.name,
        })),
      /** The area a route belongs to; '' if not found. Backfills area_id for older records saved before it existed. */
      areaIdForRoute: (routeId: string) =>
        routeId ? String(areas.find((area) => area.routes.some((route) => String(route.id) === routeId))?.id ?? '') : '',
    }),
    [areas],
  );
}

/** Area and route pickers for the quick "Add customer" popups. Values are ids as strings, '' = none. */
export function CustomerAreaRouteFields({
  areaId,
  routeId,
  onChange,
  className,
}: {
  areaId: string;
  routeId: string;
  onChange: (values: { area_id: string; route_id: string }) => void;
  className: string;
}) {
  const { areaOptions, routeOptions } = useAreaRouteOptions();

  return (
    <>
      <OperationField label="Area">
        <SearchSelect
          value={areaId}
          onChange={(value) => {
            if (value !== areaId) onChange({ area_id: value, route_id: '' });
          }}
          options={areaOptions}
          placeholder="Select area"
          emptyOption="No area"
          searchPlaceholder="Search area..."
          className={className}
        />
      </OperationField>
      <OperationField label="Route">
        <SearchSelect
          value={routeId}
          onChange={(value) => onChange({ area_id: areaId, route_id: value })}
          options={routeOptions(areaId)}
          placeholder={areaId ? 'Select route' : 'Select an area first'}
          emptyOption="No route"
          searchPlaceholder="Search route..."
          disabled={!areaId}
          className={className}
        />
      </OperationField>
    </>
  );
}
