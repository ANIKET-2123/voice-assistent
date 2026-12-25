import React from 'react';
import { useNavigate } from 'react-router-dom';
import { SurveyManagerPanel } from '../../components/SurveyManagerPanel';

export const AdminSurveysPage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <SurveyManagerPanel
      onResumeSession={(sessionId) => {
        navigate(`/survey/active/session/${encodeURIComponent(sessionId)}`);
      }}
    />
  );
};
