import { extendTheme } from '@chakra-ui/react';

const colors = {
  brand: {
    50: '#e7f1ff',
    100: '#c7dcff',
    200: '#a3c6ff',
    300: '#7eaefb',
    400: '#5a96ee',
    500: '#3f7ddb',
    600: '#2f63b0',
    700: '#214986',
    800: '#13305d',
    900: '#061834',
  },
  slate: {
    50: '#f8fafc',
    100: '#edf2f7',
    200: '#d8e0ea',
    300: '#bdc8d5',
    400: '#95a4b5',
    500: '#708399',
    600: '#536176',
    700: '#394658',
    800: '#202e3f',
    900: '#0c1a2a',
  },
};

const theme = extendTheme({
  colors,
  fonts: {
    heading: "'Trebuchet MS', 'Segoe UI', 'Tahoma', sans-serif",
    body: "'Trebuchet MS', 'Segoe UI', 'Tahoma', sans-serif",
    mono: "'Consolas', 'Lucida Console', monospace",
  },
  radii: {
    sm: '10px',
    md: '14px',
    lg: '18px',
    xl: '22px',
  },
  shadows: {
    outline: '0 0 0 3px rgba(63, 125, 219, 0.35)',
    panel:
      '0 12px 30px -14px rgba(8, 33, 74, 0.38), 0 8px 18px -16px rgba(8, 33, 74, 0.34)',
  },
  styles: {
    global: {
      'html, body, #root': {
        width: '100%',
        height: '100%',
      },
      body: {
        color: 'slate.800',
        background:
          'radial-gradient(1100px 560px at 3% -10%, rgba(99, 179, 237, 0.24), transparent 62%), radial-gradient(900px 460px at 100% 0%, rgba(49, 130, 206, 0.14), transparent 60%), linear-gradient(180deg, #f4f9ff 0%, #eef4fb 100%)',
      },
      '*::selection': {
        background: 'rgba(63, 125, 219, 0.25)',
      },
      '*::-webkit-scrollbar': {
        width: '10px',
        height: '10px',
      },
      '*::-webkit-scrollbar-thumb': {
        background: 'rgba(57, 70, 88, 0.36)',
        borderRadius: '12px',
      },
      '*::-webkit-scrollbar-track': {
        background: 'rgba(189, 200, 213, 0.22)',
      },
    },
  },
  components: {
    Button: {
      defaultProps: {
        colorScheme: 'brand',
        size: 'sm',
      },
      baseStyle: {
        borderRadius: '12px',
        fontWeight: '600',
      },
    },
    Input: {
      defaultProps: {
        variant: 'filled',
      },
      variants: {
        filled: {
          field: {
            borderRadius: '10px',
            bg: 'white',
            _hover: {
              bg: 'white',
            },
            _focusVisible: {
              boxShadow: 'outline',
              bg: 'white',
            },
          },
        },
      },
    },
    Select: {
      defaultProps: {
        variant: 'filled',
      },
      variants: {
        filled: {
          field: {
            borderRadius: '10px',
            bg: 'white',
            _hover: {
              bg: 'white',
            },
            _focusVisible: {
              boxShadow: 'outline',
              bg: 'white',
            },
          },
        },
      },
    },
    Card: {
      baseStyle: {
        container: {
          borderRadius: '18px',
          borderWidth: '1px',
          borderColor: 'rgba(140, 158, 180, 0.28)',
          bg: 'rgba(255, 255, 255, 0.88)',
          boxShadow: 'panel',
          backdropFilter: 'blur(7px)',
        },
      },
    },
    AlertDialog: {
      baseStyle: {
        dialog: {
          borderRadius: '16px',
        },
      },
    },
    Checkbox: {
      baseStyle: {
        control: {
          borderRadius: '6px',
        },
      },
    },
  },
});

export default theme;
