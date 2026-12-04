import { User } from '../models/User.js';
import { getTokenFromRequest, verifyAuthToken } from '../utils/jwt.js';

export async function authenticate(req, res, next) {
  try {
    const token = getTokenFromRequest(req);
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    let decoded;
    try {
      decoded = verifyAuthToken(token);
    } catch {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired authentication token',
      });
    }

    const user = await User.findById(decoded.userId)
      .select('+sessionVersion')
      .populate('role', 'name displayName permissions isActive')
      .lean();

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account not found',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Account is disabled. Please contact administration.',
      });
    }

    if (user.role && user.role.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'Assigned role is disabled.',
      });
    }

    const tokenSessionVersion = Number.isInteger(decoded.sessionVersion) ? decoded.sessionVersion : 0;
    if (tokenSessionVersion !== (user.sessionVersion || 0)) {
      return res.status(401).json({
        success: false,
        message: 'Session expired due to password change. Please log in again.',
      });
    }

    // Invalidate tokens issued before the latest password change
    if (user.passwordChangedAt && decoded.iat) {
      const changedAtSeconds = Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);
      if (decoded.iat < changedAtSeconds) {
        return res.status(401).json({
          success: false,
          message: 'Session expired due to password change. Please log in again.',
        });
      }
    }

    // Always derive role and permissions from database, never from client or token claims alone
    req.user = {
      id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      profilePhotoUrl: user.profilePhotoUrl || '',
      roleId: user.role?._id || user.role,
      roleName: user.role?.name || user.roleName,
      permissions: user.role?.permissions || [],
      otrProfile: user.otrProfile || null,
      isActive: user.isActive,
      ...(user.roleName === 'SUPER_ADMIN'
        ? {
            accessEmail: user.accessEmail || '',
            accessEmailVerified: Boolean(user.accessEmailVerified),
          }
        : {}),
    };

    return next();
  } catch (err) {
    return next(err);
  }
}
