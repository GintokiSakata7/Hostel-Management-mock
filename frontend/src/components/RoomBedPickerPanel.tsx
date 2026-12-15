import { useEffect, useMemo, useState } from 'react';
import { BedDouble, Building2, CheckCircle2, Clock, ExternalLink, Search } from 'lucide-react';
import { useBuilding } from './BuildingContext';
import { useToast } from './ToastContext';

interface RoomBedPickerPanelProps {
  student: { id: string; name: string };
  onAllocated: () => void;
  onClose: () => void;
  onOpenRoomsPage?: () => void;
  showSuccessBanner?: boolean;
}

/**
 * Clean inline/modal bed selector used both right after adding a new student
 * ("Next: Allocate Room") and when clicking an Unallocated student badge.
 */
export default function RoomBedPickerPanel({
  student,
  onAllocated,
  onClose,
  onOpenRoomsPage,
  showSuccessBanner = false
}: RoomBedPickerPanelProps) {
  const { showToast } = useToast();
  const { selectedBuildingId, buildings, fetchBuildings } = useBuilding();

  const [buildingFilter, setBuildingFilter] = useState<string>(selectedBuildingId || 'all');
  const [rooms, setRooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [floorFilter, setFloorFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedBed, setSelectedBed] = useState<{ bedId: string; bedIndex: number; roomNumber: string; buildingName?: string } | null>(null);
  const [allocating, setAllocating] = useState(false);

  const currentMonth = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSelectedBed(null);
    fetch(`/api/rooms/${buildingFilter || 'all'}?month=${currentMonth}`)
      .then(r => (r.ok ? r.json() : []))
      .then(data => {
        if (!active) return;
        setRooms(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (active) setRooms([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buildingFilter, currentMonth]);

  const roomsWithVacantBeds = useMemo(() => {
    return rooms
      .map(r => {
        const vacantBeds = (r.beds || []).filter((b: any) => b.status === 'available');
        return { ...r, vacantBeds };
      })
      .filter(r => r.vacantBeds.length > 0);
  }, [rooms]);

  const floors = useMemo(() => {
    return Array.from(new Set(roomsWithVacantBeds.map(r => String(r.floor)))).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
  }, [roomsWithVacantBeds]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roomsWithVacantBeds.filter(r => {
      if (floorFilter !== 'all' && String(r.floor) !== floorFilter) return false;
      if (q && !String(r.id).toLowerCase().includes(q) && !String(r.buildingName || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [roomsWithVacantBeds, floorFilter, search]);

  const handleConfirmAllocate = async () => {
    if (!selectedBed) {
      showToast('Select a vacant bed first', 'error');
      return;
    }
    setAllocating(true);
    try {
      const res = await fetch('/api/beds/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bedId: selectedBed.bedId, studentId: student.id })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(
          `Allocated ${student.name} to Room ${selectedBed.roomNumber} (Bed ${selectedBed.bedIndex})!`,
          'success'
        );
        fetchBuildings().catch(() => {});
        onAllocated();
      } else {
        showToast(data.error || 'Failed to allocate bed', 'error');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setAllocating(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
      {showSuccessBanner && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 12px',
            borderRadius: 12,
            background: 'rgba(34, 197, 94, 0.1)',
            border: '1px solid rgba(34, 197, 94, 0.28)',
            color: 'var(--success)',
            fontSize: '0.82rem',
            fontWeight: 600
          }}
        >
          <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
          <span>
            <strong>{student.name}</strong> has been added! Select a vacant bed below to complete room allocation.
          </span>
        </div>
      )}

      {/* Filters Row */}
      <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
        {buildings.length > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 150px' }}>
            <Building2 size={14} color="var(--text-muted)" />
            <select
              className="custom-input custom-select"
              value={buildingFilter}
              onChange={(e) => {
                setBuildingFilter(e.target.value);
                setFloorFilter('all');
              }}
              style={{ padding: '7px 10px', fontSize: '0.8rem' }}
            >
              <option value="all">All Buildings</option>
              {buildings.map(b => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
        )}

        <div className="search-bar" style={{ flex: '1 1 160px', padding: '6px 10px' }}>
          <Search size={14} color="var(--text-muted)" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search room number…"
            style={{ fontSize: '0.82rem' }}
          />
        </div>
      </div>

      {/* Floor Pills */}
      {floors.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setFloorFilter('all')}
            style={{
              padding: '4px 10px',
              borderRadius: 999,
              fontSize: '0.73rem',
              fontWeight: 700,
              cursor: 'pointer',
              border: '1px solid',
              borderColor: floorFilter === 'all' ? 'var(--primary)' : 'var(--border-dim)',
              background: floorFilter === 'all' ? 'rgba(249,115,22,0.14)' : 'var(--surface-3)',
              color: floorFilter === 'all' ? 'var(--primary)' : 'var(--text-muted)'
            }}
          >
            All Floors
          </button>
          {floors.map(f => (
            <button
              key={f}
              type="button"
              onClick={() => setFloorFilter(f)}
              style={{
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: '0.73rem',
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid',
                borderColor: floorFilter === f ? 'var(--primary)' : 'var(--border-dim)',
                background: floorFilter === f ? 'rgba(249,115,22,0.14)' : 'var(--surface-3)',
                color: floorFilter === f ? 'var(--primary)' : 'var(--text-muted)'
              }}
            >
              Floor {f}
            </button>
          ))}
        </div>
      )}

      {/* Vacant Rooms & Beds List */}
      <div style={{ maxHeight: 290, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingRight: 2 }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
            <Clock size={18} className="animate-spin" style={{ margin: '0 auto 8px', color: 'var(--primary)' }} />
            Loading vacant beds…
          </div>
        ) : filteredRooms.length === 0 ? (
          <div style={{
            textAlign: 'center',
            padding: '1.75rem 1rem',
            borderRadius: 12,
            background: 'var(--surface-3)',
            border: '1px solid var(--border-dim)',
            color: 'var(--text-muted)',
            fontSize: '0.82rem'
          }}>
            No vacant beds found in this selection. You can allocate later or switch to the Rooms page.
          </div>
        ) : (
          filteredRooms.map(room => (
            <div
              key={room.dbId || `${room.buildingId}-${room.id}`}
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--surface-3)',
                border: selectedBed?.roomNumber === room.id && selectedBed?.buildingName === room.buildingName
                  ? '1px solid rgba(249,115,22,0.45)'
                  : '1px solid var(--border-dim)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--text-main)' }}>
                  Room {room.id}
                  <span style={{ fontWeight: 500, fontSize: '0.74rem', color: 'var(--text-muted)', marginLeft: 6 }}>
                    Floor {room.floor}{room.buildingName ? ` · ${room.buildingName}` : ''}
                  </span>
                </div>
                <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--success)', background: 'rgba(34,197,94,0.12)', padding: '2px 8px', borderRadius: 999 }}>
                  {room.vacantBeds.length} vacant
                </span>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {room.vacantBeds.map((bed: any) => {
                  const isPicked = selectedBed?.bedId === bed.id;
                  return (
                    <button
                      key={bed.id}
                      type="button"
                      onClick={() => setSelectedBed({
                        bedId: bed.id,
                        bedIndex: bed.bedIndex || bed.bedNumber,
                        roomNumber: room.id,
                        buildingName: room.buildingName
                      })}
                      style={{
                        padding: '6px 11px',
                        borderRadius: 8,
                        border: '1.5px solid',
                        borderColor: isPicked ? 'var(--primary)' : 'var(--border-light)',
                        background: isPicked ? 'var(--primary)' : 'var(--surface-2)',
                        color: isPicked ? '#ffffff' : 'var(--text-main)',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        transition: 'all 0.15s ease'
                      }}
                    >
                      <BedDouble size={13} /> Bed {bed.bedIndex || bed.bedNumber}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer Actions */}
      <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', paddingTop: 4, borderTop: '1px solid var(--border-dim)' }}>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className="secondary-btn"
            onClick={onClose}
            disabled={allocating}
            style={{ padding: '9px 14px', fontSize: '0.8rem' }}
          >
            Allocate Later
          </button>
          {onOpenRoomsPage && (
            <button
              type="button"
              className="secondary-btn"
              onClick={onOpenRoomsPage}
              disabled={allocating}
              style={{ padding: '9px 12px', fontSize: '0.8rem' }}
              title="Open full Rooms & Beds view"
            >
              <ExternalLink size={13} /> Rooms Tab
            </button>
          )}
        </div>

        <button
          type="button"
          className="primary-btn"
          disabled={!selectedBed || allocating}
          onClick={handleConfirmAllocate}
          style={{ padding: '9px 18px', fontSize: '0.84rem', opacity: !selectedBed ? 0.55 : 1 }}
        >
          <BedDouble size={15} />
          <span>
            {allocating
              ? 'Assigning…'
              : selectedBed
                ? `Assign Room ${selectedBed.roomNumber} · Bed ${selectedBed.bedIndex}`
                : 'Select a Bed'}
          </span>
        </button>
      </div>
    </div>
  );
}
