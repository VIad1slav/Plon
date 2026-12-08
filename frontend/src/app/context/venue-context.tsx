import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { useAuth } from './auth-context';

export interface Venue {
  id: string;
  name: string;
  address: string;
  cuisineType: string;
  deliveryWindowFrom: string;
  deliveryWindowTo: string;
  lat: number;
  lng: number;
  isMain: boolean;
}

interface VenueContextType {
  venues: Venue[];
  activeVenue: Venue | null;
  setActiveVenue: (venue: Venue | null) => void;
  addVenue: (venue: Omit<Venue, 'id'>) => void;
  updateVenue: (id: string, venue: Partial<Venue>) => void;
  deleteVenue: (id: string) => void;
  showAllVenues: boolean;
  setShowAllVenues: (show: boolean) => void;
}

const VenueContext = createContext<VenueContextType | undefined>(undefined);

export const VenueProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [venues, setVenues] = useState<Venue[]>([
    {
      id: '1',
      name: 'Trattoria Bella Vista',
      address: 'ul. Marszałkowska 45, 00-001 Warszawa',
      cuisineType: 'italian',
      deliveryWindowFrom: '06:00',
      deliveryWindowTo: '10:00',
      lat: 52.2297,
      lng: 21.0122,
      isMain: true,
    },
  ]);
  
  const [activeVenue, setActiveVenue] = useState<Venue | null>(venues[0]);
  const [showAllVenues, setShowAllVenues] = useState<boolean>(true);

  // Первое заведение ресторан указывает при регистрации — показываем именно его.
  const { user } = useAuth();
  useEffect(() => {
    const profile = user?.profile ?? {};
    const name = typeof profile.firstVenueName === 'string' ? profile.firstVenueName : '';
    if (!name) return;
    const venue: Venue = {
      id: 'main',
      name,
      address: typeof profile.firstVenueAddress === 'string' ? profile.firstVenueAddress : '',
      cuisineType: typeof profile.cuisineType === 'string' ? profile.cuisineType : 'other',
      deliveryWindowFrom: typeof profile.deliveryWindowFrom === 'string' ? profile.deliveryWindowFrom : '06:00',
      deliveryWindowTo: typeof profile.deliveryWindowTo === 'string' ? profile.deliveryWindowTo : '10:00',
      // Координаты появятся с геокодированием адреса; пока — центр Варшавы.
      lat: 52.2297,
      lng: 21.0122,
      isMain: true,
    };
    setVenues([venue]);
    setActiveVenue(venue);
  }, [user?.id, user?.profile]);

  const addVenue = (venue: Omit<Venue, 'id'>) => {
    const newVenue: Venue = {
      ...venue,
      id: Date.now().toString(),
    };
    setVenues([...venues, newVenue]);
    
    // Set as active if it's the first venue
    if (venues.length === 0) {
      setActiveVenue(newVenue);
    }
  };

  const updateVenue = (id: string, updatedVenue: Partial<Venue>) => {
    setVenues(venues.map(v => v.id === id ? { ...v, ...updatedVenue } : v));
    
    // Update active venue if it's the one being updated
    if (activeVenue?.id === id) {
      setActiveVenue({ ...activeVenue, ...updatedVenue });
    }
  };

  const deleteVenue = (id: string) => {
    const filtered = venues.filter(v => v.id !== id);
    setVenues(filtered);
    
    // If deleted venue was active, switch to first available
    if (activeVenue?.id === id) {
      setActiveVenue(filtered.length > 0 ? filtered[0] : null);
    }
  };

  return (
    <VenueContext.Provider
      value={{
        venues,
        activeVenue,
        setActiveVenue,
        addVenue,
        updateVenue,
        deleteVenue,
        showAllVenues,
        setShowAllVenues,
      }}
    >
      {children}
    </VenueContext.Provider>
  );
};

export const useVenue = () => {
  const context = useContext(VenueContext);
  if (context === undefined) {
    throw new Error('useVenue must be used within a VenueProvider');
  }
  return context;
};
