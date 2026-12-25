const express = require('express');
const {
  authenticate,
  requireAnyPermission,
} = require('../middleware/auth.middleware');
const {
  listRoles,
  createRole,
  updateRole,
  deleteRole,
  reorderRole,
} = require('../controllers/roles.controller');

const router = express.Router();

router.use(authenticate);
router.get(
  '/',
  requireAnyPermission('roles:manage', 'documents:manage_access', 'users:manage', 'workspace:manage'),
  listRoles
);
router.post('/', createRole);
router.patch('/:id/reorder', reorderRole);
router.patch('/:id', updateRole);
router.delete('/:id', deleteRole);

module.exports = router;
