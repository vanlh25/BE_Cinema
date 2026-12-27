export enum EAudienceType {
  ADULT = 'ADULT',
  // Học sinh, sinh viên có thẻ
  STUDENT = 'STUDENT',
  // Người dưới 13 tuổi
  CHILD = 'CHILD',
}

export const AUDIENCE_LABELS: Record<EAudienceType, string> = {
  [EAudienceType.ADULT]: 'Người lớn',
  [EAudienceType.STUDENT]: 'Học sinh, sinh viên',
  [EAudienceType.CHILD]: 'Trẻ em',
};
