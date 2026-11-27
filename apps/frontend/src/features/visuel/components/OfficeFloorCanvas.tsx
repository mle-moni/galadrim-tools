import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useNow } from "@/debug/clock";

import type { ApiOfficeRoom } from "@galadrim-tools/shared";

import type { ApiRoomReservationWithUser } from "@/integrations/backend/reservations";

import { getCanvasCoordinates, isPointInPolygon } from "../utils/coordinates";
import { useElementSize } from "../utils/useElementSize";

const BASE_WIDTH = 1980;
const BASE_HEIGHT = 1080;
const ASPECT_RATIO = BASE_WIDTH / BASE_HEIGHT;

function getActiveReservationsByRoomId(
    reservations: ApiRoomReservationWithUser[],
    now: Date,
): Map<number, ApiRoomReservationWithUser> {
    const nowMs = now.getTime();

    const earliestByRoom = new Map<
        number,
        {
            reservation: ApiRoomReservationWithUser;
            startMs: number;
        }
    >();

    for (const reservation of reservations) {
        const startMs = Date.parse(reservation.start);
        const endMs = Date.parse(reservation.end);
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

        if (!(startMs < nowMs && nowMs < endMs)) continue;

        const existing = earliestByRoom.get(reservation.officeRoomId);
        if (!existing || startMs < existing.startMs) {
            earliestByRoom.set(reservation.officeRoomId, { reservation, startMs });
        }
    }

    const activeByRoom = new Map<number, ApiRoomReservationWithUser>();
    for (const [roomId, value] of earliestByRoom) {
        activeByRoom.set(roomId, value.reservation);
    }

    return activeByRoom;
}

function getReservationOwnerLabel(reservation: ApiRoomReservationWithUser): string {
    return reservation.user?.username ?? reservation.titleComputed ?? "Quelqu'un";
}

// Phoneboxes are shown on the map but can't be booked from the app.
function isRoomBookable(room: ApiOfficeRoom): boolean {
    return room.isBookable && !room.isPhonebox;
}

function getPolygonArea(points: ApiOfficeRoom["config"]["points"]): number {
    let area = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        area += (points[j].x + points[i].x) * (points[j].y - points[i].y);
    }
    return Math.abs(area / 2);
}

// Rooms are drawn with opaque fills, so a room nested inside another one (e.g. a phonebox
// inside an open space) must be drawn after it, otherwise it gets hidden.
function sortRoomsForDrawing(rooms: ApiOfficeRoom[]): ApiOfficeRoom[] {
    return rooms
        .map((room) => ({ room, area: getPolygonArea(room.config.points) }))
        .sort((a, b) => b.area - a.area)
        .map(({ room }) => room);
}

function getRoomAtPoint(
    rooms: ApiOfficeRoom[],
    point: { x: number; y: number },
    canvas: HTMLCanvasElement,
): ApiOfficeRoom | null {
    for (let i = rooms.length - 1; i >= 0; i--) {
        const room = rooms[i];
        const polygon = room.config.points.map((p) => getCanvasCoordinates(p, canvas));
        if (polygon.length < 3) continue;
        if (isPointInPolygon(point, polygon)) return room;
    }

    return null;
}

export default function OfficeFloorCanvas(props: {
    rooms: ApiOfficeRoom[];
    reservations: ApiRoomReservationWithUser[];
    onRoomClick: (room: ApiOfficeRoom) => void;
    highlightedRoomIds?: Set<number>;
}) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    const { width: wrapperWidth } = useElementSize(wrapperRef);

    const canvasWidth = useMemo(() => {
        const target = Math.min(500, Math.max(360, Math.floor(wrapperWidth || 500)));
        return target;
    }, [wrapperWidth]);

    const canvasHeight = useMemo(() => {
        return Math.floor(canvasWidth / ASPECT_RATIO);
    }, [canvasWidth]);

    const roomsInDrawOrder = useMemo(() => sortRoomsForDrawing(props.rooms), [props.rooms]);

    const [hoveredRoomId, setHoveredRoomId] = useState<number | null>(null);
    const [hoveredPoint, setHoveredPoint] = useState<{ x: number; y: number } | null>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const [tooltipSize, setTooltipSize] = useState<{ width: number; height: number } | null>(null);

    const hoveredRoom = useMemo(() => {
        if (hoveredRoomId === null) return null;
        return props.rooms.find((room) => room.id === hoveredRoomId) ?? null;
    }, [hoveredRoomId, props.rooms]);

    const now = useNow({ intervalMs: 60_000 });

    const activeReservationsByRoomId = useMemo(() => {
        return getActiveReservationsByRoomId(props.reservations, now);
    }, [now, props.reservations]);

    const reservedRoomIds = useMemo(() => {
        return new Set(activeReservationsByRoomId.keys());
    }, [activeReservationsByRoomId]);

    const hoveredRoomReservedNow = useMemo(() => {
        if (!hoveredRoom) return null;
        if (!isRoomBookable(hoveredRoom)) return null;
        return reservedRoomIds.has(hoveredRoom.id);
    }, [hoveredRoom, reservedRoomIds]);

    const hoveredRoomActiveReservation = useMemo(() => {
        if (!hoveredRoom) return null;
        if (!isRoomBookable(hoveredRoom)) return null;
        return activeReservationsByRoomId.get(hoveredRoom.id) ?? null;
    }, [activeReservationsByRoomId, hoveredRoom]);

    const tooltipStyle = useMemo<CSSProperties | undefined>(() => {
        if (!hoveredRoom || !hoveredPoint) return undefined;

        const offset = 20;
        const width = tooltipSize?.width ?? 220;
        const height = tooltipSize?.height ?? 48;

        const canFitRight = hoveredPoint.x + offset + width <= canvasWidth;
        const preferredLeft = canFitRight
            ? hoveredPoint.x + offset
            : hoveredPoint.x - offset - width;
        const left = Math.min(Math.max(0, preferredLeft), canvasWidth - width);

        const canFitAbove = hoveredPoint.y - offset - height >= 0;
        const preferredTop = canFitAbove
            ? hoveredPoint.y - offset - height
            : hoveredPoint.y + offset;
        const top = Math.min(Math.max(0, preferredTop), canvasHeight - height);

        return { left, top };
    }, [
        canvasHeight,
        canvasWidth,
        hoveredPoint,
        hoveredRoom,
        tooltipSize?.height,
        tooltipSize?.width,
    ]);

    const hoveredRoomStatus = useMemo(() => {
        if (!hoveredRoom) return null;

        if (hoveredRoom.isPhonebox) {
            return { className: "text-sky-700", text: "Phonebox · non réservable" };
        }

        if (!hoveredRoom.isBookable) {
            return { className: "text-slate-600", text: "Non réservable" };
        }

        if (hoveredRoomReservedNow === null) return null;

        if (hoveredRoomReservedNow) {
            const owner = hoveredRoomActiveReservation
                ? ` par ${getReservationOwnerLabel(hoveredRoomActiveReservation)}`
                : "";
            return { className: "text-destructive", text: `Occupée${owner}` };
        }

        return { className: "text-emerald-700", text: "Libre" };
    }, [hoveredRoom, hoveredRoomActiveReservation, hoveredRoomReservedNow]);

    useLayoutEffect(() => {
        if (!hoveredRoom) {
            setTooltipSize(null);
            return;
        }

        const tooltip = tooltipRef.current;
        if (!tooltip) return;

        const rect = tooltip.getBoundingClientRect();
        setTooltipSize({ width: rect.width, height: rect.height });
    }, [hoveredRoom]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.clearRect(0, 0, canvasWidth, canvasHeight);

        ctx.fillStyle = "rgba(0,0,0,0)";
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);

        for (const room of roomsInDrawOrder) {
            const polygon = room.config.points.map((p) => getCanvasCoordinates(p, canvas));
            if (polygon.length < 3) continue;

            const bookable = isRoomBookable(room);
            const reserved = bookable && reservedRoomIds.has(room.id);
            const isHovered = hoveredRoomId === room.id;
            const isHighlighted = props.highlightedRoomIds?.has(room.id);

            const fill = room.isPhonebox
                ? "#e0f2fe" // sky-100
                : !bookable
                  ? "#e2e8f0" // slate-200
                  : reserved
                    ? "#fecaca" // red-200
                    : "#dcfce7"; // green-100
            const hoverFill = room.isPhonebox
                ? "#bae6fd" // sky-200
                : !bookable
                  ? "#cbd5e1" // slate-300
                  : reserved
                    ? "#fca5a5" // red-300
                    : "#bbf7d0"; // green-200
            const highlightedFill = "#fef08a"; // yellow-200

            ctx.beginPath();
            polygon.forEach((pt, idx) => {
                if (idx === 0) ctx.moveTo(pt.x, pt.y);
                else ctx.lineTo(pt.x, pt.y);
            });
            ctx.closePath();

            ctx.fillStyle = isHighlighted ? highlightedFill : isHovered ? hoverFill : fill;
            ctx.fill();

            ctx.strokeStyle = isHighlighted
                ? "#eab308" // yellow-500
                : room.isPhonebox
                  ? isHovered
                      ? "#0ea5e9"
                      : "#7dd3fc" // sky-500 / sky-300
                  : !bookable
                    ? isHovered
                        ? "#64748b"
                        : "#94a3b8" // slate-500 / slate-400
                    : reserved
                      ? "#fca5a5" // red-300
                      : "#bbf7d0"; // green-200
            ctx.lineWidth = isHighlighted || isHovered ? 2 : 1;
            ctx.stroke();
        }
    }, [
        canvasHeight,
        canvasWidth,
        hoveredRoomId,
        props.highlightedRoomIds,
        reservedRoomIds,
        roomsInDrawOrder,
    ]);

    return (
        <div ref={wrapperRef} className="relative h-[275px] w-full max-w-[500px]">
            {hoveredRoom && hoveredPoint && (
                <div
                    ref={tooltipRef}
                    className="pointer-events-none absolute z-50 max-w-[220px] rounded-md border bg-background/95 px-2 py-1 text-xs shadow-sm backdrop-blur"
                    style={tooltipStyle}
                >
                    <div className="font-semibold text-foreground">
                        {hoveredRoom.hasTv ? `${hoveredRoom.name} 📺` : hoveredRoom.name}
                    </div>
                    {hoveredRoomStatus && (
                        <div className={hoveredRoomStatus.className}>{hoveredRoomStatus.text}</div>
                    )}
                </div>
            )}

            <canvas
                ref={canvasRef}
                width={canvasWidth}
                height={canvasHeight}
                onMouseMove={(event) => {
                    const canvas = canvasRef.current;
                    if (!canvas) return;

                    const rect = canvas.getBoundingClientRect();
                    const scaleX = rect.width ? canvas.width / rect.width : 1;
                    const scaleY = rect.height ? canvas.height / rect.height : 1;

                    const x = (event.clientX - rect.left) * scaleX;
                    const y = (event.clientY - rect.top) * scaleY;

                    const hovered = getRoomAtPoint(roomsInDrawOrder, { x, y }, canvas);
                    setHoveredRoomId(hovered?.id ?? null);
                    setHoveredPoint(hovered ? { x, y } : null);
                    canvas.style.cursor =
                        hovered && isRoomBookable(hovered) ? "pointer" : "default";
                }}
                onMouseLeave={() => {
                    const canvas = canvasRef.current;
                    if (!canvas) return;
                    setHoveredRoomId(null);
                    setHoveredPoint(null);
                    canvas.style.cursor = "default";
                }}
                onClick={(event) => {
                    const canvas = canvasRef.current;
                    if (!canvas) return;

                    const rect = canvas.getBoundingClientRect();
                    const scaleX = rect.width ? canvas.width / rect.width : 1;
                    const scaleY = rect.height ? canvas.height / rect.height : 1;

                    const x = (event.clientX - rect.left) * scaleX;
                    const y = (event.clientY - rect.top) * scaleY;

                    const clicked = getRoomAtPoint(roomsInDrawOrder, { x, y }, canvas);
                    if (!clicked) return;
                    if (!isRoomBookable(clicked)) return;
                    props.onRoomClick(clicked);
                }}
                style={{ display: "block" }}
            />
        </div>
    );
}
