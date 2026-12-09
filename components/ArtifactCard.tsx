'use client';

import React, { useState } from 'react';
import { Artifact } from '../types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090';

// 파일 타입별 아이콘 + 색상 + 앱 이름
const FILE_CONFIG: Record<string, { icon: string; label: string; color: string; bgColor: string; appName: string }> = {
  pptx: { icon: 'P', label: 'PowerPoint', color: '#D24726', bgColor: '#FEF2F0', appName: 'PowerPoint' },
  xlsx: { icon: 'X', label: 'Excel', color: '#217346', bgColor: '#F0F7F3', appName: 'Excel' },
  pdf:  { icon: 'PDF', label: 'PDF', color: '#F40F02', bgColor: '#FEF0F0', appName: 'Preview' },
  docx: { icon: 'W', label: 'Word', color: '#2B579A', bgColor: '#F0F3F8', appName: 'Word' },
  csv:  { icon: 'CSV', label: 'CSV', color: '#4A90D9', bgColor: '#F0F5FB', appName: 'Numbers' },
  png:  { icon: 'IMG', label: 'Image', color: '#9B59B6', bgColor: '#F5F0F8', appName: 'Preview' },
  jpg:  { icon: 'IMG', label: 'Image', color: '#9B59B6', bgColor: '#F5F0F8', appName: 'Preview' },
  html: { icon: '<>', label: 'HTML', color: '#E44D26', bgColor: '#FEF2EE', appName: 'Browser' },
};

const DEFAULT_CONFIG = { icon: 'F', label: 'File', color: '#6B7280', bgColor: '#F3F4F6', appName: 'Default App' };

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface ArtifactCardProps {
  artifact: Artifact;
}

export default function ArtifactCard({ artifact }: ArtifactCardProps) {
  const config = FILE_CONFIG[artifact.type] || DEFAULT_CONFIG;
  const [opening, setOpening] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const downloadUrl = `${API_BASE}/api/v1/artifacts/download?file_path=${encodeURIComponent(artifact.file_path)}&file_name=${encodeURIComponent(artifact.file_name)}`;

  const handleOpenInApp = async () => {
    setOpening(true);
    try {
      const resp = await fetch(`${API_BASE}/api/v1/artifacts/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_path: artifact.file_path }),
      });
      const data = await resp.json();
      if (data.success) {
        setToast(`✓ ${config.appName}에서 열었습니다`);
      } else {
        setToast('열기 실패');
      }
    } catch (e) {
      setToast('오류가 발생했습니다');
    } finally {
      setOpening(false);
      setTimeout(() => setToast(null), 2500);
    }
  };

  const handleDownload = () => {
    window.open(downloadUrl, '_blank');
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '14px 16px',
        borderRadius: '12px',
        border: '1px solid #E5E7EB',
        backgroundColor: '#FFFFFF',
        maxWidth: '440px',
        marginTop: '8px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
      }}
    >
      {/* 파일 정보 헤더 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        {/* 파일 아이콘 */}
        <div
          style={{
            width: '48px',
            height: '48px',
            borderRadius: '10px',
            backgroundColor: config.bgColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: '15px', fontWeight: 700, color: config.color }}>
            {config.icon}
          </span>
        </div>

        {/* 파일명 + 메타 */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: '14px',
              fontWeight: 600,
              color: '#1F2937',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {artifact.file_name}
          </div>
          <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '2px' }}>
            {config.label}
            {artifact.file_size > 0 && ` · ${formatFileSize(artifact.file_size)}`}
            {artifact.mode === 'desktop_native' && ' · 실시간 생성'}
          </div>
        </div>
      </div>

      {/* 액션 버튼들 */}
      <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
        {/* Open in App — 메인 버튼 */}
        <button
          onClick={handleOpenInApp}
          disabled={opening}
          style={{
            flex: 1,
            padding: '8px 14px',
            borderRadius: '8px',
            border: 'none',
            backgroundColor: config.color,
            color: '#FFFFFF',
            fontSize: '13px',
            fontWeight: 600,
            cursor: opening ? 'not-allowed' : 'pointer',
            opacity: opening ? 0.6 : 1,
            transition: 'all 0.15s',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
          }}
          onMouseEnter={(e) => {
            if (!opening) e.currentTarget.style.opacity = '0.9';
          }}
          onMouseLeave={(e) => {
            if (!opening) e.currentTarget.style.opacity = '1';
          }}
        >
          {opening ? '여는 중...' : `${config.appName}에서 열기`}
        </button>

        {/* Download — 보조 버튼 */}
        <button
          onClick={handleDownload}
          title="다운로드"
          style={{
            padding: '8px 12px',
            borderRadius: '8px',
            border: '1px solid #E5E7EB',
            backgroundColor: '#FFFFFF',
            color: '#6B7280',
            fontSize: '12px',
            fontWeight: 500,
            cursor: 'pointer',
            transition: 'all 0.15s',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = '#F9FAFB';
            e.currentTarget.style.color = '#1F2937';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = '#FFFFFF';
            e.currentTarget.style.color = '#6B7280';
          }}
        >
          ↓
        </button>
      </div>

      {/* Toast 메시지 */}
      {toast && (
        <div
          style={{
            fontSize: '11px',
            color: config.color,
            padding: '4px 0',
            textAlign: 'center',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
