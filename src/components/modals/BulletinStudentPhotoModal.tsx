import React, { useState, useEffect } from 'react';
import { X, Camera, CheckCircle2, Image as ImageIcon } from 'lucide-react';
import { Student } from '../../types';
import { StudentPhotoPicker, getDefaultAvatar } from '../StudentPhotoPicker';
import { getCleanStudentNames } from '../../lib/schoolUtils';

interface BulletinStudentPhotoModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: Student | null;
  onSavePhoto: (studentId: string, newPhotoUrl: string) => void;
}

export const BulletinStudentPhotoModal: React.FC<BulletinStudentPhotoModalProps> = ({
  isOpen,
  onClose,
  student,
  onSavePhoto
}) => {
  const [draftPhotoUrl, setDraftPhotoUrl] = useState<string>('');

  useEffect(() => {
    if (isOpen && student) {
      setDraftPhotoUrl(student.photoUrl || getDefaultAvatar(student.gender || 'M'));
    }
  }, [isOpen, student]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !student) return null;

  const cleanNames = getCleanStudentNames(student);
  const fullName = `${(cleanNames.lastName || student.lastName || '').toUpperCase()} ${cleanNames.firstName || student.firstName || ''}`.trim();

  const handleConfirm = () => {
    if (!draftPhotoUrl) return;
    onSavePhoto(student.id, draftPhotoUrl);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm print:hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base leading-tight">
                Photo d'Identité sur le Bulletin
              </h3>
              <p className="text-[11px] text-slate-300 font-semibold mt-0.5 truncate max-w-[260px] sm:max-w-xs">
                {fullName} {student.registrationNumber ? `• ${student.registrationNumber}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 text-xs font-semibold flex items-start space-x-2.5">
            <ImageIcon className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
            <span>
              Importez une photo depuis votre appareil ou prenez une photo par webcam. Elle sera enregistrée sur la fiche de l'élève et affichée immédiatement en haut à droite sur son bulletin du collège (écran, impression et PDF).
            </span>
          </div>

          <StudentPhotoPicker
            photoUrl={draftPhotoUrl}
            onChange={(url) => setDraftPhotoUrl(url)}
            gender={student.gender || 'M'}
            studentName={fullName}
          />
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end space-x-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center space-x-1.5 shadow-md shadow-indigo-600/25 transition-all cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Appliquer sur le Bulletin</span>
          </button>
        </div>
      </div>
    </div>
  );
};
