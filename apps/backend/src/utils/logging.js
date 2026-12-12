function logInternalError(event, error, status) {
  const code = error?.code;
  const metadata = {
    ...(Number.isInteger(status) && { status }),
    ...(typeof code === 'string' && /^[A-Z0-9_]{2,32}$/.test(code) && { code }),
  };
  console.error(event, metadata);
}

module.exports = { logInternalError };
