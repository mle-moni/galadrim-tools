import type { ApiOffice, ApiOfficeFloor, ApiOfficeRoom } from "@galadrim-tools/shared";
import { queryOptions } from "@tanstack/react-query";

import { fetchBackendJson } from "./client";
import { queryKeys } from "./query-keys";

const PAGE_SIZE = 100;

// Adomin lists are paginated: fetch every page, otherwise rows past the first page
// (e.g. recently created rooms, which have the highest ids) are silently dropped.
async function fetchAdominModel<TModel>(model: string): Promise<TModel[]> {
    const rows: TModel[] = [];

    for (let pageIndex = 1; ; pageIndex++) {
        const res = await fetchBackendJson<
            { data: TModel[]; meta?: { lastPage?: number } },
            unknown
        >(`/adomin/api/models/crud/${model}?pageIndex=${pageIndex}&pageSize=${PAGE_SIZE}`, "GET");

        if (!res.ok) {
            throw new Error(`Impossible de récupérer ${model}`);
        }

        rows.push(...res.json.data);

        const lastPage = res.json.meta?.lastPage ?? pageIndex;
        if (pageIndex >= lastPage || res.json.data.length < PAGE_SIZE) break;
    }

    return rows;
}

export function officesQueryOptions() {
    return queryOptions({
        queryKey: queryKeys.offices(),
        queryFn: () => fetchAdominModel<ApiOffice>("Office"),
        retry: false,
    });
}

export function officeFloorsQueryOptions() {
    return queryOptions({
        queryKey: queryKeys.officeFloors(),
        queryFn: () => fetchAdominModel<ApiOfficeFloor>("OfficeFloor"),
        retry: false,
    });
}

export function officeRoomsQueryOptions() {
    return queryOptions({
        queryKey: queryKeys.officeRooms(),
        queryFn: () => fetchAdominModel<ApiOfficeRoom>("OfficeRoom"),
        retry: false,
    });
}
