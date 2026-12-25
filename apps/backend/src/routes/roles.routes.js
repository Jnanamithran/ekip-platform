const express = require('express');
const {
  authenticate,
  requireAnyPermission,
} = require('../middleware/auth.middleware');
const { ROLE_LIST_PERMISSIONS } = require('../utils/permissions');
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
  requireAnyPermission(...ROLE_LIST_PERMISSIONS),
  listRoles
);
router.post('/', createRole);
router.patch('/:id/reorder', reorderRole);
router.patch('/:id', updateRole);
router.delete('/:id', deleteRole);

module.exports = router;
