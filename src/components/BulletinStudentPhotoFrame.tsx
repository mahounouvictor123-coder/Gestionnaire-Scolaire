import React, { useRef, useState, useEffect } from 'react';
import { Camera, Upload, User } from 'lucide-react';
import { Student } from '../types';
import { processImageFile } from './StudentPhotoPicker';
import { getCleanStudentNames } from '../lib/schoolUtils';

interface BulletinStudentPhotoFrameProps {
  student: Student;
  isSpecimen?: boolean;
  onQuickUploadPhoto?: (newPhotoDataUrl: string) => void;
  onOpenPhotoModal?: () => void;
}

export const BulletinStudentPhotoFrame: React.FC<BulletinStudentPhotoFrameProps> = ({
  student,
  isSpecimen = false,
  onQuickUploadPhoto,
  onOpenPhotoModal
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [student.id, student.photoUrl]);

  const cleanNames = getCleanStudentNames(student);
  const initials = `${(cleanNames.lastName || student.lastName || 'E')[0] || 'E'}${(cleanNames.firstName || student.firstName || '')[0] || ''}`.toUpperCase();
  const hasPhoto = Boolean(student.photoUrl && student.photoUrl.trim().length > 0 && !imgError);
  const canEdit = !isSpecimen && (Boolean(onOpenPhotoModal) || Boolean(onQuickUploadPhoto));

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onQuickUploadPhoto) return;
    processImageFile(file, (dataUrl) => {
      onQuickUploadPhoto(dataUrl);
    });
    e.target.value = '';
  };

  return (
    <div className="flex flex-col items-center shrink-0">
      <div
        onClick={() => {
          if (!canEdit) return;
          if (onOpenPhotoModal) {
            onOpenPhotoModal();
          } else {
            fileInputRef.current?.click();
          }
        }}
        className={`relative group w-[74px] h-[90px] sm:w-[84px] sm:h-[102px] border-2 border-slate-900 bg-slate-50 overflow-hidden shadow-xs flex items-center justify-center ${
          canEdit ? 'cursor-pointer hover:border-indigo-700 transition-colors' : ''
        }`}
        title={
          canEdit
            ? "Cliquer pour importer ou modifier la photo d'identité de l'élève"
            : "Photo d'identité de l'élève (Collège)"
        }
      >
        {hasPhoto ? (
          <img
            src={student.photoUrl}
            alt={`Photo de ${cleanNames.lastName || student.lastName}`}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover object-top"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 bg-slate-100 p-1 text-center">
            <User className="h-7 w-7 text-slate-400 mb-0.5" />
            <span className="text-[8px] font-black uppercase tracking-wider text-slate-500 leading-tight">
              PHOTO
            </span>
            <span className="text-[7px] font-bold text-slate-400">{initials}</span>
          </div>
        )}

        {/* Overlay interactif à l'écran (masqué à l'impression) */}
        {canEdit && (
          <div className="absolute inset-0 bg-slate-950/55 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white text-center p-1 print:hidden">
            <Camera className="h-4 w-4 mb-0.5 text-indigo-300" />
            <span className="text-[8px] font-black uppercase leading-tight">
              Changer Photo
            </span>
          </div>
        )}

        {/* Petite pastille caméra discrète (masquée à l'impression) */}
        {canEdit && (
          <span className="absolute bottom-1 right-1 p-1 rounded-full bg-indigo-600 text-white shadow-xs print:hidden group-hover:scale-110 transition-transform">
            <Camera className="h-2.5 w-2.5" />
          </span>
        )}
      </div>

      {/* Bouton rapide d'importation directe sous le cadre (masqué à l'impression) */}
      {canEdit && (
        <div className="mt-1 flex items-center space-x-1 print:hidden">
          {onQuickUploadPhoto && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[8.5px] font-extrabold flex items-center space-x-1 transition-colors cursor-pointer"
                title="Importer directement une photo depuis votre appareil"
              >
                <Upload className="h-2.5 w-2.5" />
                <span>Importer</span>
              </button>
            </>
          )}
          {onOpenPhotoModal && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPhotoModal();
              }}
              className="p-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 transition-colors cursor-pointer"
              title="Caméra / Galerie / Options photo"
            >
              <Camera className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
