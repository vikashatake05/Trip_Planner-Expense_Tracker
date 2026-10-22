import React from 'react';
import { Menu, Search, Bell } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export default function Header({ onToggleSidebar }) {
  const { user } = useAuth();
  const displayName = user?.user_metadata?.name || user?.email?.split('@')[0] || 'Traveler';
  const initials = user?.user_metadata?.avatar || displayName.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() || 'TL';

  return (
    <header className="app-header">
      <div className="header-left">
        <button 
          className="mobile-toggle"
          onClick={onToggleSidebar}
          aria-label="Toggle navigation menu"
        >
          <Menu size={22} />
        </button>

        <div className="header-search">
          <Search className="search-icon" />
          <input 
            type="text" 
            placeholder="Search trips, expenses..." 
            aria-label="Search"
          />
        </div>
      </div>

      <div className="header-right">
        <button className="icon-btn" aria-label="Notifications">
          <Bell size={18} />
          <span className="notification-badge" />
        </button>

        <div className="user-profile">
          <div className="user-avatar">
            {initials}
          </div>
          <div className="user-info">
            <span className="user-name">{displayName}</span>
            <span className="user-role">Trip Planner</span>
          </div>
        </div>
      </div>
    </header>
  );
}
