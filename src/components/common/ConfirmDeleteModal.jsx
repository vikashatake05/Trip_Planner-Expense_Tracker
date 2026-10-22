import React from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

/**
 * A styled confirmation modal for destructive actions like deleting a trip.
 * Replaces window.confirm() with a polished UI that includes loading state.
 *
 * @param {boolean} isOpen      - Whether the modal is visible
 * @param {function} onClose    - Called when the user cancels or clicks the backdrop
 * @param {function} onConfirm  - Called when the user clicks the confirm/delete button
 * @param {string} tripName     - Name of the trip being deleted (displayed in the modal)
 * @param {boolean} isDeleting  - Shows a loading spinner on the confirm button
 */
export default function ConfirmDeleteModal({ isOpen, onClose, onConfirm, tripName, isDeleting = false }) {
  if (!isOpen) return null;

  return (
    <div 
      className="confirm-delete-overlay"
      onClick={!isDeleting ? onClose : undefined}
    >
      <div 
        className="confirm-delete-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Warning Icon */}
        <div className="confirm-delete-icon-wrapper">
          <AlertTriangle size={28} />
        </div>

        {/* Title */}
        <h2 className="confirm-delete-title">Delete Trip</h2>

        {/* Trip name callout */}
        <div className="confirm-delete-trip-name">
          "{tripName}"
        </div>

        {/* Warning message */}
        <p className="confirm-delete-message">
          This will <strong>permanently delete</strong> the trip and all associated data including:
        </p>

        <ul className="confirm-delete-list">
          <li>All expenses and receipts</li>
          <li>Itinerary plans and activities</li>
          <li>Settlement and split data</li>
        </ul>

        <p className="confirm-delete-warning">
          This action cannot be undone.
        </p>

        {/* Action Buttons */}
        <div className="confirm-delete-actions">
          <button
            type="button"
            className="btn-secondary confirm-delete-cancel"
            onClick={onClose}
            disabled={isDeleting}
          >
            Cancel
          </button>

          <button
            type="button"
            className="btn-danger confirm-delete-confirm"
            onClick={onConfirm}
            disabled={isDeleting}
          >
            {isDeleting ? (
              <>
                <Loader2 size={16} className="spinner" />
                <span>Deleting…</span>
              </>
            ) : (
              <span>Delete Trip</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
