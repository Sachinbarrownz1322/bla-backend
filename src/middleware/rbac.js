export function authorizeRoles(...allowedRoles) {
  const normalized = allowedRoles.map((r) => r.toUpperCase());
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    if (!normalized.includes(String(req.user.roleName || '').toUpperCase())) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: insufficient role privileges',
      });
    }

    return next();
  };
}

export function authorizePermissions(...requiredPermissions) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    if (req.user.roleName === 'SUPER_ADMIN' || req.user.permissions.includes('*')) {
      return next();
    }

    const hasAll = requiredPermissions.every((perm) => req.user.permissions.includes(perm));
    if (!hasAll) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: missing required permission',
      });
    }

    return next();
  };
}
