import React from 'react';
import { useNavigate } from 'react-router-dom';
import { AISurveyCreator } from '../../components/AISurveyCreator';
import type { MicPermissionState } from '../../types';

interface AdminSurveyCreatorPageProps {
  micPermission: MicPermissionState;
  onPermissionChange: (state: MicPermissionState) => void;
}

export const AdminSurveyCreatorPage: React.FC<AdminSurveyCreatorPageProps> = ({
  micPermission,
  onPermissionChange,
}) => {
  const navigate = useNavigate();
  return (
    <AISurveyCreator
      micPermission={micPermission}
      onPermissionChange={onPermissionChange}
      onPublished={() => navigate('/admin/surveys')}
    />
  );
};
